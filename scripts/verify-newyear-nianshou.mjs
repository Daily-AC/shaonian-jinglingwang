#!/usr/bin/env node
/**
 * 2027 元旦限定神兽「年兽」全量逻辑验收脚本 (`scripts/verify-newyear-nianshou.mjs`)
 *
 * 覆盖：
 * 1. 核心数据兼容红线（ALL_SPECIES=166 / EXP1=40 / CHARMS=10 / COSTUMES=6 / FULL_DEX_TOTAL=462 / Epoch-1 字典未改动）
 * 2. 4 个东八区权威时间窗口（before / qualify / grace / ended）+ 节后首登零资格
 * 3. 防并发双领（Promise.all 原子单发 + 幂等 alreadyClaimed）
 * 4. 删角重建防刷 + 已删槽位 412 SLOT_RETIRED 保护
 * 5. 满队 6 只自动入仓（不虚增 wildCaught）
 * 6. tutorialStep < 2 门槛拦截（409 TUTORIAL_INCOMPLETE）
 * 7. 满配年兽全字段 & 精确 CP（2,940~3,005）& 零触碰 player_mails
 * 8. SNJW / SNJD 二进制往返无损编解码 + 服务端二进制存档重读
 * 9. 图鉴未拥有隐藏分母（维持 206）& 拥有显示纪念收录 + 公平排位 + 大招注册 / 咆哮音效 / 源站资产路由
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createAppServer } from '../server/app.ts';
import { validateFairBuilds } from '../server/pvp/roster.ts';
import {
  CONTENT_TYPE_SNAPSHOT_BIN,
  MAX_SAVE_CONTAINER_ITEMS,
  validateSaveSlotPayload,
} from '../shared/protocol.ts';
import {
  applyDelta,
  decodeSnapshot,
  encodeDelta,
  encodeSnapshot,
  getDefaultDictionary,
} from '../shared/saveCodec/index.ts';
import {
  buildMaxedNianshouInstance,
  getNewYearNianshouPhase,
  getNewYearNianshouSummary,
  NEW_YEAR_2027_CLAIM_DEADLINE_MS,
  NEW_YEAR_2027_EVENT_KEY,
  NEW_YEAR_2027_QUALIFY_END_MS,
  NEW_YEAR_2027_QUALIFY_START_MS,
  NIANSHOU_CAUGHT_MAP,
  NIANSHOU_EQUIPPED_SKILLS,
  NIANSHOU_MAX_CHARMS,
  NIANSHOU_MAX_NATURE,
} from '../shared/newYearNianshou.ts';
import {
  EVENT_LIMITED_SPECIES_IDS,
  EVENT_SKILLS,
  EVENT_SPECIES,
} from '../src/data/eventSpecies.ts';
import { EXP1_SPECIES } from '../src/data/exp1Species.ts';
import { FULL_DEX_TOTAL } from '../src/data/fullDexArchive.ts';
import { ALL_SKILLS, SKILLS } from '../src/data/skills.ts';
import {
  ALL_SPECIES,
  getHurtSpriteAssetPath,
  getSpriteAssetPath,
  HURT_SPRITE_IDS,
  PLAYABLE_SPECIES,
  SPECIES,
} from '../src/data/sprites.ts';
import { CHARMS, CHARMS_BY_ID, COSTUMES, COSTUMES_BY_ID } from '../src/data/world.ts';
import { getBattleHurtPath } from '../src/engine/battleSetup.ts';
import { calcPetCp, calcStats, createSpriteInstance, getTotalEvs } from '../src/engine/core.ts';
import { createFreshSave } from '../src/engine/save.ts';
import { extractCanonicalAssetPath, getAssetCandidates } from '../src/utils/assetUrl.ts';
import { computeSpeciesCrySignature } from '../src/v2/battle/battleJuiceAudio.ts';
import { SIGNATURE_VFX_REGISTRY } from '../src/v2/battle/battleVfxPixi.ts';
import {
  buildDexCollectionSets,
  computeDexDisplaySummary,
  filterDexEntries,
  filterVisibleDexEntries,
} from '../src/v2/dex/pokedexFilters.ts';

// ==================== 1. 静态红线 & 物种/技能/满配数值校验 ====================
assert.equal(ALL_SPECIES.length, 166, 'ALL_SPECIES 必须严格保持 166');
assert.equal(EXP1_SPECIES.length, 40, 'EXP1_SPECIES 必须严格保持 40');
assert.equal(CHARMS.length, 10, 'CHARMS 必须严格保持 10');
assert.equal(COSTUMES.length, 6, 'COSTUMES 必须严格保持 6');
assert.equal(FULL_DEX_TOTAL, 462, 'FULL_DEX_TOTAL 必须严格保持 462');
assert.equal(HURT_SPRITE_IDS.size, 18, '核心 HURT_SPRITE_IDS 必须保持 18');
assert.equal(EVENT_SPECIES.length, 1);
assert.equal(EVENT_SKILLS.length, 4);

const nianshou = SPECIES.nianshou;
assert.ok(nianshou, 'SPECIES 必须包含 nianshou');
assert.ok(PLAYABLE_SPECIES.some((s) => s.id === 'nianshou'), 'PLAYABLE_SPECIES 必须包含 nianshou');
assert.equal(ALL_SPECIES.some((s) => s.id === 'nianshou'), false, 'nianshou 不得混入 ALL_SPECIES');
assert.equal(nianshou.dexId, 544);
assert.equal(nianshou.name, '年兽');
assert.deepEqual(nianshou.types, ['火', '圣']);
assert.equal(nianshou.isLegendary, true);
assert.equal(nianshou.hasShinyAsset, true);
const bst = Object.values(nianshou.baseStats).reduce((a, b) => a + b, 0);
assert.equal(bst, 692, `年兽种族值总和必须为 692，实际 ${bst}`);

for (const sk of EVENT_SKILLS) {
  assert.ok(SKILLS[sk.id], `SKILLS 缺少限定技能 ${sk.id}`);
  assert.equal(ALL_SKILLS.some((s) => s.id === sk.id), false, `${sk.id} 不得混入 ALL_SKILLS`);
}
const allSkillNames = Object.values(SKILLS).map((s) => s.name);
for (const sk of EVENT_SKILLS) {
  assert.equal(
    allSkillNames.filter((n) => n === sk.name).length,
    1,
    `限定技能名 ${sk.name} 全仓不得重名`,
  );
}

// 受伤立绘路径与异色受伤立绘路径校验
assert.equal(getSpriteAssetPath('nianshou', false), './assets/sprites/nianshou.png');
assert.equal(getSpriteAssetPath('nianshou', true), './assets/sprites/nianshou_shiny.png');
assert.equal(getHurtSpriteAssetPath('nianshou', false), './assets/sprites/nianshou_hurt.png');
assert.equal(getHurtSpriteAssetPath('nianshou', true), './assets/sprites/nianshou_shiny_hurt.png');
assert.equal(getBattleHurtPath('nianshou', false), './assets/sprites/nianshou_hurt.png');
assert.equal(getBattleHurtPath('nianshou', true), './assets/sprites/nianshou_shiny_hurt.png');

// Epoch-1 字典未改动，年兽与新技能全部走 UTF-8 溢出通道
const dict = getDefaultDictionary();
assert.equal(dict.numIdToSpecies(544), undefined, 'Epoch-1 不得占用 #544 槽位');
assert.equal(dict.speciesToNumId('nianshou'), undefined, 'nianshou 必须走 dictId=0 溢出');
for (const sk of EVENT_SKILLS) {
  assert.equal(dict.skills.has(sk.id), false, `新技能 ${sk.id} 必须走 dictId=0 溢出`);
}

// 满配年兽面板 & CP 校验
const samplePet = buildMaxedNianshouInstance({ nowMs: NEW_YEAR_2027_QUALIFY_START_MS });
const sampleStats = calcStats(samplePet);
const sampleCp = calcPetCp(samplePet);
const summary = getNewYearNianshouSummary();
assert.equal(samplePet.level, 100);
assert.equal(samplePet.exp, 0);
assert.equal(samplePet.gender, 'M');
assert.deepEqual(samplePet.ivs, { hp: 31, atk: 31, def: 31, spatk: 31, spdef: 31, spd: 31 });
assert.deepEqual(samplePet.evs, { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 });
assert.equal(getTotalEvs(samplePet.evs), 510);
assert.equal(samplePet.nature, NIANSHOU_MAX_NATURE);
assert.equal(samplePet.crownGrade, 5);
assert.equal(samplePet.isShiny, true);
assert.equal(samplePet.friendship, 5);
assert.deepEqual(samplePet.skillIds, [...NIANSHOU_EQUIPPED_SKILLS]);
assert.equal(samplePet.learnedSkillIds.length, nianshou.learnset.length);
for (const sid of samplePet.skillIds) {
  assert.equal(samplePet.skillPps[sid], SKILLS[sid].pp);
}
assert.deepEqual(samplePet.charms, [...NIANSHOU_MAX_CHARMS]);
for (const cid of samplePet.charms) {
  assert.ok(cid && CHARMS_BY_ID[cid]?.rarity === '优秀', `护符 ${cid} 必须是现网优秀护符`);
}
assert.equal(samplePet.isStarter, undefined);
assert.equal(samplePet.caughtMap, NIANSHOU_CAUGHT_MAP);
assert.equal(samplePet.caughtDate, '2027-01-01');
assert.equal(samplePet.hp, sampleStats.hp);
assert.ok(sampleCp >= 2940 && sampleCp <= 3005, `满配年兽 CP=${sampleCp} 应在 2940..3005 之间`);
assert.equal(summary.cp, sampleCp);

// 公平排位合法性
const fairCheck = validateFairBuilds([
  {
    speciesId: 'nianshou',
    nature: '固执Ⅲ',
    evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 },
    skillIds: [...NIANSHOU_EQUIPPED_SKILLS],
  },
]);
assert.equal(fairCheck.ok, true, `公平排位应支持年兽: ${JSON.stringify(fairCheck)}`);

// VFX / Web Audio / 源站资产路由
assert.equal(SIGNATURE_VFX_REGISTRY.suiyan_shenpao, 'nianshou_roar');
const crySig = computeSpeciesCrySignature('nianshou', 1.0);
assert.ok(crySig.baseFreq < 150 && crySig.endFreq < crySig.baseFreq, '年兽咆哮应为低沉下行声线');
for (const p of [
  './assets/sprites/nianshou.png',
  './assets/sprites/nianshou_shiny.png',
  './assets/sprites/nianshou_hurt.png',
  './assets/sprites/nianshou_shiny_hurt.png',
  './assets/v2/battle/vfx/sig_nianshou_burst.png',
  './assets/ui/newyear-nianshou-banner.webp',
  './assets/ui/ny27_title_logo.png',
  './assets/ui/ny27_frame_ornament.png',
  './assets/ui/ny27_frame_ornament_portrait.png',
  './assets/ui/ny27_cta_button.png',
  './assets/ui/ny27_name_plaque.png',
]) {
  assert.equal(extractCanonicalAssetPath(p), p, `extractCanonicalAssetPath 必须保留原路径: ${p}`);
  const cands = getAssetCandidates(p);
  assert.ok(cands.includes(p), `getAssetCandidates 必须包含源站路径 ${p}`);
  assert.ok(fs.existsSync(path.join('public', p.replace(/^\.\//, ''))), `缺少生产资产文件: ${p}`);
}

console.log(
  `PASS  1/5 静态红线、满配年兽数值（BST=${bst}，CP=${sampleCp}，六维=${JSON.stringify(sampleStats)}）、排位、VFX/音效与资产路由`,
);

// ==================== 2. SNJW / SNJD 二进制无损往返编解码 ====================
const baseSave = createFreshSave(0, '贺岁测试', 'M', '0001 源深镇', 'huoxintu', '10082027');
const withNianshouSave = structuredClone(baseSave);
const clonedPet = buildMaxedNianshouInstance({ uid: 'ny27_codec_test', nowMs: NEW_YEAR_2027_QUALIFY_START_MS });
withNianshouSave.party.push(clonedPet);
withNianshouSave.seenSpecies.push('nianshou');
withNianshouSave.caughtSpecies.push('nianshou');

assert.equal(validateSaveSlotPayload(withNianshouSave, 0).ok, true);
const snSnap = encodeSnapshot(withNianshouSave);
const decSnap = decodeSnapshot(snSnap.frame).save;
assert.equal(encodeSnapshot(decSnap).stateHashHex, snSnap.stateHashHex, 'SNJW 状态哈希必须 100% 一致');
assert.deepEqual(decSnap.party[1], clonedPet, 'SNJW 往返后年兽全部字段必须零丢失');
assert.ok(decSnap.caughtSpecies.includes('nianshou'));

const snDelta = encodeDelta(baseSave, withNianshouSave, { expectedVersion: 1 });
const decDelta = applyDelta(baseSave, snDelta.frame).save;
assert.equal(encodeSnapshot(decDelta).stateHashHex, snSnap.stateHashHex, 'SNJD 状态哈希必须 100% 一致');
assert.deepEqual(decDelta.party[1], clonedPet, 'SNJD 增量往返后年兽全部字段必须零丢失');
console.log('PASS  2/5 SNJW / SNJD 二进制溢出无损往返编解码');

// ==================== 3. 图鉴隐藏分母（206）与拥有后纪念收录校验 ====================
const validIds = new Set(Object.keys(SPECIES));
const allPlayableIds = PLAYABLE_SPECIES.map((s) => s.id);
const dexEntries = PLAYABLE_SPECIES.map((sp) => ({
  key: sp.id,
  dexId: sp.dexId,
  name: sp.name,
  types: sp.types,
  metal: sp.starTier.metal,
  archiveNote: '-',
  species: sp,
}));

// 场景 A：玩家尚未拥有 nianshou（即使已集齐全部 206 只常规可玩精灵）
const nonLimitedIds = allPlayableIds.filter((id) => !EVENT_LIMITED_SPECIES_IDS.has(id));
assert.equal(nonLimitedIds.length, 206, '常规可玩图鉴分母必须恒定为 206');
const fullStandardSave = {
  caughtSpecies: [...nonLimitedIds],
  party: nonLimitedIds.slice(0, 6).map((id) => createSpriteInstance(id, 50, { isShiny: true })),
  storage: nonLimitedIds.slice(6).map((id) => createSpriteInstance(id, 50, { isShiny: true })),
  flags: {},
};
const unownedSets = buildDexCollectionSets(fullStandardSave, validIds);
const unownedSummary = computeDexDisplaySummary(allPlayableIds, unownedSets, EVENT_LIMITED_SPECIES_IDS);
assert.equal(unownedSummary.standardTotal, 206);
assert.equal(unownedSummary.ownedStandardCount, 206);
assert.equal(unownedSummary.ownedLimitedCount, 0);
assert.equal(unownedSummary.counterText, '206 / 206 可玩');
assert.equal(unownedSummary.missingShinySummary.totalMissing, 0, '未拥有年兽时绝不卡缺异色');
const visibleUnowned = filterVisibleDexEntries(dexEntries, unownedSets, EVENT_LIMITED_SPECIES_IDS);
assert.equal(visibleUnowned.some((e) => e.key === 'nianshou'), false, '未拥有时图鉴列表不得泄露年兽');
assert.equal(
  filterDexEntries(
    visibleUnowned,
    { ownershipFilter: 'all', tierFilter: 'all', typeFilter: 'ALL', query: '年兽' },
    unownedSets,
  ).length,
  0,
  '未拥有时搜索年兽也应保持隐藏',
);

// 场景 B：玩家已拥有满配五品异色 nianshou
const ownedSave = {
  ...fullStandardSave,
  caughtSpecies: [...nonLimitedIds, 'nianshou'],
  storage: [...fullStandardSave.storage, clonedPet],
};
const ownedSets = buildDexCollectionSets(ownedSave, validIds);
const ownedSummary = computeDexDisplaySummary(allPlayableIds, ownedSets, EVENT_LIMITED_SPECIES_IDS);
assert.equal(ownedSummary.standardTotal, 206);
assert.equal(ownedSummary.ownedStandardCount, 206);
assert.equal(ownedSummary.ownedLimitedCount, 1);
assert.equal(ownedSummary.counterText, '206 / 206 + 1 限定');
assert.equal(ownedSummary.missingShinySummary.totalMissing, 0);
const visibleOwned = filterVisibleDexEntries(dexEntries, ownedSets, EVENT_LIMITED_SPECIES_IDS);
assert.equal(visibleOwned.some((e) => e.key === 'nianshou'), true, '已拥有时图鉴必须展示年兽条目');
console.log('PASS  3/5 图鉴未拥有隐藏分母（206/206）与拥有显示纪念收录（206/206 + 1 限定）');

// ==================== 4. 服务端时间窗 / 资格 / 并发 / 防刷 / 满队 / 教学门槛 ====================
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-nianshou-'));
const dbPath = path.join(tmpDir, 'test.sqlite');
let clockMs = NEW_YEAR_2027_QUALIFY_START_MS - 1_000; // 2026-12-31 23:59:59+08:00 (before)

const app = createAppServer({
  dbPath,
  distDir: tmpDir,
  assetArchiveDir: null,
  rateLimitMax: 500,
  now: () => clockMs,
});

try {
  const { url } = await app.listen(0, '127.0.0.1');

  async function createAccount(tag) {
    const username = `ny27_${tag}_${randomBytes(4).toString('hex')}`;
    const password = randomBytes(12).toString('hex');
    const reg = await fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(reg.status, 201, `register ${tag}`);
    const data = await reg.json();
    const token = data.token;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Page-Account': String(data.user.id),
    };
    const apiGet = (p, extra = {}) => fetch(`${url}${p}`, { headers: { ...headers, ...extra } });
    const apiPost = (p, body, extra = {}) =>
      fetch(`${url}${p}`, {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(body),
      });
    const apiPutSave = (slotIndex, save, expectedVersion) =>
      fetch(`${url}/api/save/${slotIndex}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ save, expectedVersion }),
      });
    return { username, password, user: data.user, token, headers, apiGet, apiPost, apiPutSave };
  }

  function seedSlotStorageInDb(userId, slotIndex, saveObj) {
    const seedDb = new DatabaseSync(dbPath);
    try {
      seedDb
        .prepare('UPDATE saves SET payload_json = ?, payload_bin = NULL WHERE user_id = ? AND slot_index = ?')
        .run(JSON.stringify(saveObj), userId, slotIndex);
    } finally {
      seedDb.close();
    }
  }

  async function makeSlotAtStep(acct, slotIndex, step, opts = {}) {
    const created = await acct.apiPost(`/api/save/${slotIndex}/create`, {
      playerName: opts.name ?? '元旦勇士',
      gender: 'M',
      serverName: '0001 源深镇',
      starterId: 'huoxintu',
    });
    assert.equal(created.status, 201);
    const base = await created.json();
    if (step === 0 && !opts.fillParty && !opts.fillStorage) return base;
    const next = structuredClone(base.save);
    next.flags.tutorialStep = step;
    if (step >= 2) {
      next.stats.wildCaught = 1;
      next.caughtSpecies.push('mianmianqiu');
      next.seenSpecies.push('mianmianqiu');
    }
    if (opts.fillParty) {
      while (next.party.length < 6) {
        next.party.push(createSpriteInstance('mianmianqiu', 12));
      }
    }
    if (opts.fillStorage) {
      // Seed full 16,384-item storage directly in SQLite (HTTP JSON PUT caps payload size well below 16,384 pets)
      const templatePet = createSpriteInstance('mianmianqiu', 10);
      while (next.storage.length < MAX_SAVE_CONTAINER_ITEMS) {
        next.storage.push({ ...templatePet, uid: `st_${next.storage.length}` });
      }
      seedSlotStorageInDb(acct.user.id, slotIndex, next);
      return { save: next, version: base.version };
    }
    const put = await acct.apiPutSave(slotIndex, next, base.version);
    assert.equal(put.status, 200);
    const putJson = await put.json();
    return { save: next, version: putJson.version };
  }

  // ---- Window 1: BEFORE (2026-12-31 23:59:59+08:00) ----
  assert.equal(getNewYearNianshouPhase(clockMs), 'before');
  const acctBefore = await createAccount('before');
  const slotBefore = await makeSlotAtStep(acctBefore, 0, 2);
  const stBefore = await (await acctBefore.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stBefore.phase, 'before');
  assert.equal(stBefore.qualified, false);
  assert.equal(stBefore.canClaimNow, false);
  const claimBefore = await acctBefore.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotBefore.version,
  });
  assert.equal(claimBefore.status, 403);
  assert.equal((await claimBefore.json()).error, 'EVENT_NOT_STARTED');

  // ---- Window 2: QUALIFY (2027-01-01 00:00:00+08:00 ~ 2027-01-03 23:59:59.999+08:00) ----
  clockMs = NEW_YEAR_2027_QUALIFY_START_MS;
  assert.equal(getNewYearNianshouPhase(clockMs), 'qualify');

  // (a) 教学门槛 tutorialStep < 2 拦截
  const acctTut = await createAccount('tut');
  const slotTut0 = await makeSlotAtStep(acctTut, 0, 0);
  // 校验零触碰 player_mails（仅有建角欢迎信，绝无元旦邮件插行）
  const mailsTut = await (await acctTut.apiGet('/api/mails')).json();
  assert.equal(mailsTut.mails.length, 1);
  assert.equal(mailsTut.mails[0].refKey, 'welcome_yuanshen');

  const stTut = await (await acctTut.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stTut.phase, 'qualify');
  assert.equal(stTut.qualified, true);
  assert.equal(stTut.canClaimNow, true);
  const blockedStep0 = await acctTut.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotTut0.version,
  });
  assert.equal(blockedStep0.status, 409);
  assert.equal((await blockedStep0.json()).error, 'TUTORIAL_INCOMPLETE');
  // 确认未消耗资格
  const stTutAfter = await (await acctTut.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stTutAfter.claimed, false);

  // 推进至 tutorialStep = 2 后，并发三次领取 -> 仅发 1 只，绝不重复！
  const nextTut = structuredClone(slotTut0.save);
  nextTut.flags.tutorialStep = 2;
  nextTut.stats.wildCaught = 1;
  nextTut.caughtSpecies.push('mianmianqiu');
  const putTut = await (await acctTut.apiPutSave(0, nextTut, slotTut0.version)).json();
  const concurrentRes = await Promise.all([
    acctTut.apiPost('/api/actions/event/claim-nianshou', { slotIndex: 0, expectedVersion: putTut.version }),
    acctTut.apiPost('/api/actions/event/claim-nianshou', { slotIndex: 0, expectedVersion: putTut.version }),
    acctTut.apiPost('/api/actions/event/claim-nianshou', { slotIndex: 0, expectedVersion: putTut.version }),
  ]);
  for (const r of concurrentRes) {
    assert.equal(r.status, 200, '并发领取必须幂等返回 200');
  }
  const concurrentBodies = await Promise.all(concurrentRes.map((r) => r.json()));
  const freshClaims = concurrentBodies.filter((b) => b.result.alreadyClaimed === false);
  const dupClaims = concurrentBodies.filter((b) => b.result.alreadyClaimed === true);
  assert.equal(freshClaims.length, 1, '并发领取仅允许 1 次实际发放');
  assert.equal(dupClaims.length, 2, '其余并发请求必须幂等返回 alreadyClaimed=true');
  const winner = freshClaims[0];
  assert.equal(winner.result.destination, 'party');
  assert.equal(winner.result.pet.speciesId, 'nianshou');
  assert.equal(winner.result.pet.caughtDate, '2027-01-01');
  const winnerCostumeBonus = COSTUMES_BY_ID[winner.save.equippedCostumeId]?.bonus;
  assert.equal(
    winner.result.pet.hp,
    calcStats(winner.result.pet, winnerCostumeBonus).hp,
    '领取年兽必须按当前装扮加成满血入队（不缺血）',
  );
  assert.equal(winner.save.stats.wildCaught, 1, '领取年兽绝不可虚增野外捕捉数');
  assert.equal(
    winner.save.party.filter((p) => p.speciesId === 'nianshou').length,
    1,
    '随身队中仅应有 1 只年兽',
  );
  // 服务端二进制快照读取验证
  const binRead = await acctTut.apiGet('/api/save/0', { Accept: CONTENT_TYPE_SNAPSHOT_BIN });
  assert.equal(binRead.status, 200);
  const decodedFromServer = decodeSnapshot(new Uint8Array(await binRead.arrayBuffer())).save;
  const serverPet = decodedFromServer.party.find((p) => p.speciesId === 'nianshou');
  assert.ok(serverPet, '二进制存档重读必须包含年兽');
  assert.equal(calcPetCp(serverPet), sampleCp);

  // (b) 删角重建防刷 + 旧槽位 412 校验
  const listBeforeDel = await (await acctTut.apiGet('/api/saves')).json();
  const deleteTag = listBeforeDel.slots[0].deleteTag;
  const delRes = await fetch(`${url}/api/save/0`, {
    method: 'DELETE',
    headers: { ...acctTut.headers, 'If-Match': deleteTag },
  });
  assert.equal(delRes.status, 200);
  // 已删空槽位尝试领取 -> 412 SLOT_RETIRED
  const claimDeleted = await acctTut.apiPost(
    '/api/actions/event/claim-nianshou',
    { slotIndex: 0, expectedVersion: winner.version },
    { 'X-Slot-Version': String(winner.version) },
  );
  assert.equal(claimDeleted.status, 412);
  assert.equal((await claimDeleted.json()).error, 'SLOT_RETIRED');

  // 重建新角色并完成首抓 -> 旧版本头 412，新版本头幂等返回 alreadyClaimed=true 且绝不再发！
  clockMs += 1_000;
  const rebuilt = await makeSlotAtStep(acctTut, 0, 2, { name: '重建小号' });
  const claimStaleSlot = await acctTut.apiPost(
    '/api/actions/event/claim-nianshou',
    { slotIndex: 0, expectedVersion: rebuilt.version },
    { 'X-Slot-Version': String(winner.version) },
  );
  assert.equal(claimStaleSlot.status, 412);
  const claimRebuilt = await acctTut.apiPost(
    '/api/actions/event/claim-nianshou',
    { slotIndex: 0, expectedVersion: rebuilt.version },
    { 'X-Slot-Version': String(rebuilt.version) },
  );
  assert.equal(claimRebuilt.status, 200);
  const rebuiltJson = await claimRebuilt.json();
  assert.equal(rebuiltJson.result.alreadyClaimed, true);
  assert.equal(rebuiltJson.result.pet, null);
  assert.equal(rebuiltJson.save.party.some((p) => p.speciesId === 'nianshou'), false, '删角重建绝不可刷第二只年兽');
  assert.equal(rebuiltJson.save.storage.some((p) => p.speciesId === 'nianshou'), false);

  // (c) 满队 6 只自动入仓验证
  const acctFull = await createAccount('fullparty');
  const slotFull = await makeSlotAtStep(acctFull, 0, 2, { fillParty: true });
  assert.equal(slotFull.save.party.length, 6);
  const fullClaim = await acctFull.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotFull.version,
  });
  assert.equal(fullClaim.status, 200);
  const fullJson = await fullClaim.json();
  assert.equal(fullJson.result.alreadyClaimed, false);
  assert.equal(fullJson.result.destination, 'storage');
  assert.equal(fullJson.save.party.length, 6);
  assert.equal(fullJson.save.storage.filter((p) => p.speciesId === 'nianshou').length, 1);
  assert.ok(fullJson.save.seenSpecies.includes('nianshou'));
  assert.ok(fullJson.save.caughtSpecies.includes('nianshou'));
  assert.equal(fullJson.save.stats.wildCaught, 1);

  // (c2) 随身队未满 6 只但精灵仓库已满 -> 仍可顺利直入随身队（绝不误报 STORAGE_FULL）
  const acctPartyRoomFullStorage = await createAccount('prfull');
  const slotPartyRoom = await makeSlotAtStep(acctPartyRoomFullStorage, 0, 2, { fillStorage: true });
  assert.equal(slotPartyRoom.save.party.length, 1);
  assert.equal(slotPartyRoom.save.storage.length, MAX_SAVE_CONTAINER_ITEMS);
  const claimIntoPartyRes = await acctPartyRoomFullStorage.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotPartyRoom.version,
  });
  assert.equal(claimIntoPartyRes.status, 200, '队未满 6 只时即使仓库已满也应顺利入队');
  const claimIntoPartyJson = await claimIntoPartyRes.json();
  assert.equal(claimIntoPartyJson.result.alreadyClaimed, false);
  assert.equal(claimIntoPartyJson.result.destination, 'party');
  assert.equal(claimIntoPartyJson.save.party.length, 2);

  // (c3) 随身队满 6 只且仓库已满 -> 返回 409 STORAGE_FULL 且绝不消耗资格；腾出 1 格后立即成功
  const acctBothFull = await createAccount('both_full');
  const slotBothFull = await makeSlotAtStep(acctBothFull, 0, 2, { fillParty: true, fillStorage: true });
  assert.equal(slotBothFull.save.party.length, 6);
  assert.equal(slotBothFull.save.storage.length, MAX_SAVE_CONTAINER_ITEMS);
  const blockedFullRes = await acctBothFull.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotBothFull.version,
  });
  assert.equal(blockedFullRes.status, 409, '队满 6 且仓满必须返回 409 STORAGE_FULL');
  assert.equal((await blockedFullRes.json()).error, 'STORAGE_FULL');
  const stBothAfterFail = await (await acctBothFull.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stBothAfterFail.claimed, false, 'STORAGE_FULL 拦截绝不可消耗领取资格');
  const freedSave = structuredClone(slotBothFull.save);
  freedSave.storage.pop();
  seedSlotStorageInDb(acctBothFull.user.id, 0, freedSave);
  const claimAfterFreeRes = await acctBothFull.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotBothFull.version,
  });
  assert.equal(claimAfterFreeRes.status, 200, '腾出仓库空位后应能顺利迎回年兽');
  assert.equal((await claimAfterFreeRes.json()).result.destination, 'storage');

  // (d) 两位用户在资格窗末（2027-01-03 23:59:59.999+08:00）锁定资格但不立刻领，留到 grace & ended 测！
  clockMs = NEW_YEAR_2027_QUALIFY_END_MS;
  assert.equal(getNewYearNianshouPhase(clockMs), 'qualify');
  const acctGraceQualified = await createAccount('grace_ok');
  const slotGraceOk = await makeSlotAtStep(acctGraceQualified, 0, 2);
  const acctEndedUnclaimed = await createAccount('ended_miss');
  const slotEndedMiss = await makeSlotAtStep(acctEndedUnclaimed, 0, 2);

  // ---- Window 3: GRACE (2027-01-04 00:00:00+08:00 ~ 2027-01-10 23:59:59.999+08:00) ----
  clockMs = NEW_YEAR_2027_QUALIFY_END_MS + 1; // 2027-01-04 00:00:00.000+08:00
  assert.equal(getNewYearNianshouPhase(clockMs), 'grace');

  // 节后 1 月 4 日首次注册/登录的账号绝不授予资格！
  const acctLateNew = await createAccount('late_new');
  const slotLate = await makeSlotAtStep(acctLateNew, 0, 2);
  await acctLateNew.apiGet('/api/auth/me');
  await acctLateNew.apiGet('/api/saves');
  const stLate = await (await acctLateNew.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stLate.phase, 'grace');
  assert.equal(stLate.qualified, false, '2027-01-04 起首次登录绝不可授予资格');
  assert.equal(stLate.canClaimNow, false);
  const claimLate = await acctLateNew.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotLate.version,
  });
  assert.equal(claimLate.status, 403);
  assert.equal((await claimLate.json()).error, 'EVENT_NOT_QUALIFIED');

  // 资格窗内已锁定的账号在宽限期最后 1ms 仍可顺利补领！
  clockMs = NEW_YEAR_2027_CLAIM_DEADLINE_MS;
  assert.equal(getNewYearNianshouPhase(clockMs), 'grace');
  const stGraceOk = await (await acctGraceQualified.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stGraceOk.qualified, true);
  assert.equal(stGraceOk.canClaimNow, true);
  const claimGraceOk = await acctGraceQualified.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotGraceOk.version,
  });
  assert.equal(claimGraceOk.status, 200);
  const graceJson = await claimGraceOk.json();
  assert.equal(graceJson.result.alreadyClaimed, false);
  assert.equal(graceJson.result.pet.caughtDate, '2027-01-10');

  // ---- Window 4: ENDED (2027-01-11 00:00:00+08:00) ----
  clockMs = NEW_YEAR_2027_CLAIM_DEADLINE_MS + 1;
  assert.equal(getNewYearNianshouPhase(clockMs), 'ended');
  const stEnded = await (await acctEndedUnclaimed.apiGet('/api/events/newyear-nianshou')).json();
  assert.equal(stEnded.phase, 'ended');
  assert.equal(stEnded.qualified, true);
  assert.equal(stEnded.claimed, false);
  assert.equal(stEnded.canClaimNow, false);
  const claimEnded = await acctEndedUnclaimed.apiPost('/api/actions/event/claim-nianshou', {
    slotIndex: 0,
    expectedVersion: slotEndedMiss.version,
  });
  assert.equal(claimEnded.status, 410);
  assert.equal((await claimEnded.json()).error, 'EVENT_ENDED');

  // 数据库直查：holiday_event_grants 记录精准，player_mails 零活动邮件污染
  const verifyDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const grantCount = verifyDb
      .prepare('SELECT COUNT(*) AS cnt FROM holiday_event_grants WHERE event_key = ?')
      .get(NEW_YEAR_2027_EVENT_KEY).cnt;
    assert.equal(grantCount, 6, '应仅有 6 个资格窗内账号锁定记录（before 与 late_new 均无记录）');
    const badMails = verifyDb
      .prepare("SELECT COUNT(*) AS cnt FROM player_mails WHERE title LIKE '%年兽%' OR kind LIKE '%holiday%'")
      .get().cnt;
    assert.equal(badMails, 0, '严禁向 player_mails 插入活动邮件行');
  } finally {
    verifyDb.close();
  }

  console.log('PASS  4/5 四大时间窗、节后零资格、并发单发、删角防刷、满队入仓、教学拦截与零邮件污染');
  console.log('PASS  5/5 ALL NEW YEAR 2027 NIANSHOU CHECKS PASSED');
} finally {
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4 });
}
