/**
 * L1：存档同步浅拷贝污染导致 `PATCH /api/save/0` 422 `PATCH_VERIFY_FAILED` 与离线超进化预览脏写回归测试。
 *
 * 覆盖：
 * 1. `cloneSprite` 完整深拷贝 `SpriteInstance` 全部嵌套字段（含 `ivs`/`evs`/`skillIds`/`skillPps`/`learnedSkillIds`/`charms`/`rf`/未知嵌套键）；
 * 2. 离线超进化预览取消与确认路径对原宠及状态零污染；
 * 3. 常规进化、战斗结算（`usedOverride` `addExp`、`healParty`、大乱斗 `applyEv`）、离线超进化、温泉、主线任务、V2 桥接等全部受影响路径连续 `PATCH` 100% 返回 `200`（`0` 次 `422`）；
 * 4. `SaveSyncManager` 基线强隔离：种入基线后（含 `markCloudLoaded`、`commitBaselineAfterAck`、`adoptServerVersion`、`resolveConflictUseServer` 及网络在途期间）直接原地改写外部 `SaveSlot` 深层字段，均不污染基线且不触发 `422`；
 * 5. 旧版 `v0.8.0`（`0344f12`）格式存档兼容、多轮增量同步及重新加载持久化一致；
 * 6. 既有 409 冲突检测与合法分歧 `422 -> PUT SNJW` 兜底机制保持完好；
 * 7. `src/App.tsx` 同根因浅拷贝调用点静态防回归守卫。
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot, SpriteInstance } from '../../src/data/types.ts';
import {
  addExp,
  applyEv,
  cloneSprite,
  createSpriteInstance,
  evolveSprite,
  healParty,
} from '../../src/engine/core.ts';
import { createDemoMemorySave, createFreshSave, ensureV3State } from '../../src/engine/save.ts';
import { cloneSaveSnapshot, SaveSyncManager } from '../../src/engine/saveSync.ts';
import { storyRewardPatch } from '../../src/engine/storySave.ts';
import { cloneBattleSprite } from '../../src/v2/arena/battleCenterPresets.ts';
import { cloneSpriteInstance } from '../../src/v2/postbattle/postBattleTypes.ts';
import {
  applyDeltaAsync,
  computeStateHashHex,
  decodeSnapshotAsync,
  encodeSnapshotAsync,
  MalformedFrameError,
} from '../../shared/saveCodec/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');

interface RecordedRequest {
  method: string;
  url: string;
  status: number;
  errorCode?: string;
  bodyBytes?: number;
}

class InMemoryBinarySaveServer {
  version: number;
  save: SaveSlot;
  readonly requests: RecordedRequest[] = [];
  forceNextPatch422 = false;
  forceNextConflict: { serverVersion: number; serverSave: SaveSlot } | null = null;
  holdNextPatch: { promise: Promise<void>; release: () => void } | null = null;

  constructor(initialSave: SaveSlot, initialVersion = 10) {
    this.save = structuredClone(initialSave);
    this.version = initialVersion;
  }

  get stateHashHex(): string {
    return computeStateHashHex(this.save);
  }

  pauseNextPatch(): { reached: Promise<void>; release: () => void } {
    let release!: () => void;
    let markReached!: () => void;
    const promise = new Promise<void>((r) => {
      release = r;
    });
    const reached = new Promise<void>((r) => {
      markReached = r;
    });
    this.holdNextPatch = {
      promise: (async () => {
        markReached();
        await promise;
      })(),
      release,
    };
    return { reached, release };
  }

  installFetch(): () => void {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (this.forceNextConflict && (method === 'PATCH' || method === 'PUT')) {
        const conflict = this.forceNextConflict;
        this.forceNextConflict = null;
        const payload = {
          error: 'VERSION_CONFLICT',
          message: '云端已有更新版本',
          serverVersion: conflict.serverVersion,
          updatedAt: conflict.serverSave.updatedAt,
          save: structuredClone(conflict.serverSave),
          serverHash: computeStateHashHex(conflict.serverSave),
        };
        this.requests.push({ method, url, status: 409, errorCode: 'VERSION_CONFLICT' });
        return new Response(JSON.stringify(payload), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'PATCH') {
        if (this.holdNextPatch) {
          const gate = this.holdNextPatch;
          this.holdNextPatch = null;
          await gate.promise;
        }
        if (this.forceNextPatch422) {
          this.forceNextPatch422 = false;
          const bodyJson = JSON.stringify({
            error: 'PATCH_VERIFY_FAILED',
            message: 'Delta target hash mismatch: computed=0000000000000000, expected=1111111111111111',
          });
          this.requests.push({
            method,
            url,
            status: 422,
            errorCode: 'PATCH_VERIFY_FAILED',
            bodyBytes: Buffer.byteLength(bodyJson),
          });
          return new Response(bodyJson, {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const frame = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
        try {
          const applied = await applyDeltaAsync(this.save, frame, {
            verifyBaseHash: true,
            verifyTargetHash: true,
          });
          this.save = structuredClone(applied.save);
          this.version += 1;
          this.requests.push({ method, url, status: 200 });
          return new Response(
            JSON.stringify({
              ok: true,
              version: this.version,
              updatedAt: this.save.updatedAt,
              stateHash: applied.authoritativeHashHex,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        } catch (err) {
          if (err instanceof MalformedFrameError) {
            const bodyJson = JSON.stringify({ error: err.code, message: err.message });
            this.requests.push({
              method,
              url,
              status: err.httpStatus,
              errorCode: err.code,
              bodyBytes: Buffer.byteLength(bodyJson),
            });
            return new Response(bodyJson, {
              status: err.httpStatus,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          throw err;
        }
      }

      if (method === 'PUT') {
        const headers = new Headers(init?.headers ?? {});
        const ct = headers.get('content-type') ?? '';
        if (ct.includes('+bin') || ct.includes('octet-stream')) {
          const frame = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
          const decoded = await decodeSnapshotAsync(frame);
          this.save = structuredClone(decoded.save);
        } else {
          const text = await new Response(init?.body as BodyInit).text();
          const parsed = JSON.parse(text) as { save: SaveSlot };
          this.save = structuredClone(parsed.save);
        }
        this.version += 1;
        const hash = computeStateHashHex(this.save);
        this.requests.push({ method, url, status: 200 });
        return new Response(
          JSON.stringify({
            ok: true,
            version: this.version,
            updatedAt: this.save.updatedAt,
            stateHash: hash,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch ${method} ${url}`);
    }) as typeof fetch;

    return () => {
      globalThis.fetch = origFetch;
    };
  }
}

let restoreFetchFn: (() => void) | null = null;

afterEach(() => {
  if (restoreFetchFn) {
    restoreFetchFn();
    restoreFetchFn = null;
  }
});

describe('L1：cloneSprite 深拷贝与离线超进化预览零污染', () => {
  test('cloneSprite 隔离 SpriteInstance 全量嵌套字段（含 rf 与未知扩展对象），原宠零共享引用', () => {
    const base = createSpriteInstance('huobaotu', 50, {
      isStarter: true,
      crownTarget: 3,
      friendship: 5,
      charms: ['charm_atk_1', null, null, null, null, null],
    });
    base.rf = {
      gen: 2,
      pA: 'huoxintu',
      pB: 'youyalu',
      passives: ['ember_aura'],
      affixes: [{ id: 'atk_up', lv: 3 }],
      mut: 1,
      awake: 2,
    };
    const withExtra = base as SpriteInstance & { extraMeta?: { tags: string[]; nested: { n: number } } };
    withExtra.extraMeta = { tags: ['legacy'], nested: { n: 7 } };

    const snapBefore = JSON.stringify(withExtra);
    const cloned = cloneSprite(withExtra) as typeof withExtra;

    assert.notEqual(cloned, withExtra);
    assert.notEqual(cloned.ivs, withExtra.ivs);
    assert.notEqual(cloned.evs, withExtra.evs);
    assert.notEqual(cloned.skillIds, withExtra.skillIds);
    assert.notEqual(cloned.skillPps, withExtra.skillPps);
    assert.notEqual(cloned.learnedSkillIds, withExtra.learnedSkillIds);
    assert.notEqual(cloned.charms, withExtra.charms);
    assert.notEqual(cloned.rf, withExtra.rf);
    assert.notEqual(cloned.rf?.passives, withExtra.rf?.passives);
    assert.notEqual(cloned.rf?.affixes, withExtra.rf?.affixes);
    assert.notEqual(cloned.rf?.affixes?.[0], withExtra.rf?.affixes?.[0]);
    assert.notEqual(cloned.extraMeta, withExtra.extraMeta);
    assert.notEqual(cloned.extraMeta?.tags, withExtra.extraMeta?.tags);
    assert.notEqual(cloned.extraMeta?.nested, withExtra.extraMeta?.nested);

    // Mutate every nested container on clone
    cloned.ivs.hp = 31;
    cloned.evs.atk = 252;
    cloned.skillIds.push('lieyan');
    cloned.skillPps.lieyan = 10;
    cloned.learnedSkillIds.push('lieyan');
    cloned.charms[1] = 'charm_hp_1';
    cloned.rf!.passives!.push('new_passive');
    cloned.rf!.affixes![0]!.lv = 9;
    cloned.rf!.affixes!.push({ id: 'spd_up', lv: 1 });
    cloned.extraMeta!.tags.push('mutated');
    cloned.extraMeta!.nested.n = 99;

    assert.equal(JSON.stringify(withExtra), snapBefore, '修改深拷贝绝不可污染原宠任何嵌套字段');

    // Verify delegated V2 helpers share the same deep-clone guarantees
    const v2Cloned = cloneSpriteInstance(withExtra);
    const arenaCloned = cloneBattleSprite(withExtra, 'arena_copy');
    assert.notEqual(v2Cloned.rf, withExtra.rf);
    assert.notEqual(arenaCloned.learnedSkillIds, withExtra.learnedSkillIds);
    assert.notEqual(arenaCloned.rf, withExtra.rf);
    assert.equal(arenaCloned.uid, 'arena_copy');
  });

  test('离线超进化预览取消后原宠全字段零变化；确认后进化成功且不污染原宠', () => {
    const original = createSpriteInstance('huobaotu', 50, {
      isStarter: true,
      crownTarget: 3,
      friendship: 5,
    });
    const beforeJson = JSON.stringify(original);

    // 预览阶段（未确认 / 取消）
    const preview = cloneSprite(original);
    const previewRes = evolveSprite(preview, 'yanjingtu');
    assert.equal(previewRes.ok, true);
    assert.equal(preview.speciesId, 'yanjingtu');
    assert.equal(preview.crownGrade, 5);
    assert.equal(preview.isShiny, true);
    assert.ok(preview.ivs.hp >= 28);

    // 取消后核查原宠：ivs / learnedSkillIds / skillPps / skillIds / speciesId / crownGrade / isShiny 全字段零污染
    assert.equal(JSON.stringify(original), beforeJson);
    assert.equal(original.speciesId, 'huobaotu');
    assert.equal(original.crownGrade, 3);
    assert.equal(original.isShiny, false);

    // 确认执行阶段
    const committed = cloneSprite(original);
    const commitRes = evolveSprite(committed, 'yanjingtu');
    assert.equal(commitRes.ok, true);
    assert.equal(committed.speciesId, 'yanjingtu');
    assert.equal(committed.isShiny, true);
    assert.equal(JSON.stringify(original), beforeJson);
  });
});

describe('L1：全路径增量同步零 422 回归与 SaveSyncManager 基线强隔离', () => {
  test('常规进化 / 战斗结算(addExp, healParty, applyEv) / 离线超进化 / 温泉 / 剧情奖励 连续 PATCH 均返回 200（0 次 422）', async () => {
    const save0 = createFreshSave(0, '小智', 'M', '0001 源深镇', 'boboxiong', '20261228');
    // 准备 3 只覆盖常规进化、升级学技/回血/特训、满亲密超进化的精灵
    const evoPet = createSpriteInstance('bonaxiong', 32, { isStarter: true, crownTarget: 3 });
    const trainPet = createSpriteInstance('huoxintu', 5, { crownTarget: 3 });
    trainPet.hp = Math.max(1, trainPet.hp - 8);
    trainPet.skillPps[trainPet.skillIds[0]!] = 1;
    const megaPet = createSpriteInstance('huobaotu', 50, { crownTarget: 3, friendship: 5 });
    save0.party = [evoPet, trainPet, megaPet];
    save0.followUid = evoPet.uid;

    const server = new InMemoryBinarySaveServer(save0, 10);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 10);
    sync.markCloudLoaded(save0, 10, server.stateHashHex);

    let current = save0;

    // 1. 常规进化（bonaxiong Lv.32 -> liebowang，进化时新学 qiyushu/haixiao）
    const s1: SaveSlot = {
      ...current,
      party: current.party.map((p) => {
        if (p.uid !== evoPet.uid) return p;
        const copy = cloneSprite(p);
        const r = evolveSprite(copy, 'liebowang');
        assert.equal(r.ok, true);
        assert.ok(r.newSkills.length > 0, '常规进化应习得新技能以覆盖 learnedSkillIds/skillPps diff');
        return copy;
      }),
      updatedAt: '2026-12-28T00:01:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s1), true);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(s1));
    current = s1;

    // 2. 战斗结算：usedOverride addExp + 自动回血 healParty + 大乱斗 applyEv
    const battleParty = current.party.map(cloneSprite);
    const expGain = addExp(battleParty[1]!, 5000);
    assert.ok(expGain && expGain.newlyLearnedSkillIds.length > 0, '战斗升级应习得新技能');
    healParty(battleParty);
    const evAdded = applyEv(battleParty[0]!, 'atk', 9);
    assert.equal(evAdded, 9);
    const s2: SaveSlot = {
      ...current,
      party: battleParty,
      updatedAt: '2026-12-28T00:02:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s2), true);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(s2));
    current = s2;

    // 3. 离线超进化：先预览并模拟取消（确认零污染），再真正确认超进化
    const preMegaJson = JSON.stringify(current.party[2]);
    const previewOnly = cloneSprite(current.party[2]!);
    evolveSprite(previewOnly, 'yanjingtu');
    assert.equal(JSON.stringify(current.party[2]), preMegaJson);

    const s3: SaveSlot = {
      ...current,
      party: current.party.map((p) => {
        if (p.uid !== megaPet.uid) return p;
        const copy = cloneSprite(p);
        evolveSprite(copy, 'yanjingtu');
        return copy;
      }),
      updatedAt: '2026-12-28T00:03:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s3), true);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(s3));
    current = s3;

    // 4. 温泉完整结算 + 温泉挂机 tick
    const hotSpringParty = current.party.map(cloneSprite);
    addExp(hotSpringParty[1]!, 6000);
    const s4: SaveSlot = {
      ...current,
      party: hotSpringParty,
      updatedAt: '2026-12-28T00:04:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s4), true);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(s4));
    current = s4;

    // 5. 剧情奖励 storyRewardPatch（含 expAll）
    const rewardPatch = storyRewardPatch(current, { pearls: 500, expAll: 3000 });
    const s5: SaveSlot = {
      ...current,
      ...rewardPatch,
      updatedAt: '2026-12-28T00:05:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s5), true);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(s5));

    // 全程必须全部为 PATCH 200，零 422、零 PUT 回退
    assert.equal(server.requests.length, 5);
    for (const req of server.requests) {
      assert.equal(req.method, 'PATCH');
      assert.equal(req.status, 200);
    }
    assert.equal(server.requests.filter((r) => r.status === 422).length, 0);
  });

  test('SaveSyncManager 基线强隔离：种入基线后直接原地改写外部 SaveSlot 深层字段（含同一引用复用），delta 仍 100% 哈希匹配返回 200', async () => {
    const liveSave = createFreshSave(0, '基线测试', 'M', '0001 源深镇', 'huoxintu', '33445566');
    liveSave.party[0] = createSpriteInstance('bonaxiong', 32, { isStarter: true, crownTarget: 3 });

    const server = new InMemoryBinarySaveServer(liveSave, 20);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 20);
    sync.markCloudLoaded(liveSave, 20, server.stateHashHex);

    // 恶意绕过调用侧深拷贝：直接在外部活对象上原地修改多层嵌套字段！
    evolveSprite(liveSave.party[0]!, 'liebowang');
    liveSave.party[0]!.ivs.hp = 31;
    liveSave.party[0]!.evs.atk = 120;
    liveSave.v3!.evPool += 250;
    liveSave.flags.inPlaceMutated = 'yes';
    liveSave.updatedAt = '2026-12-28T00:10:00.000Z';

    // 甚至用浅拷贝封装（模拟老式调用侧）提交
    const next1: SaveSlot = { ...liveSave, party: [...liveSave.party] };
    assert.equal(await sync.flushSaveNow(next1), true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0]?.method, 'PATCH');
    assert.equal(server.requests[0]?.status, 200);
    assert.equal(server.save.party[0]?.speciesId, 'liebowang');
    assert.equal(server.save.party[0]?.ivs.hp, 31);
    assert.equal(server.save.party[0]?.evs.atk, 120);
    assert.equal(server.save.v3?.evPool, liveSave.v3!.evPool);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(next1));

    // 第二轮再次直接原地修改同一个 party[0] 对象引用（检验已消除 petByteCache 脏缓存漏洞！）
    addExp(liveSave.party[0]!, 8000);
    liveSave.party[0]!.skillPps[liveSave.party[0]!.skillIds[0]!] = 2;
    liveSave.updatedAt = '2026-12-28T00:11:00.000Z';
    const next2: SaveSlot = { ...liveSave, party: [...liveSave.party] };
    assert.equal(await sync.flushSaveNow(next2), true);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[1]?.method, 'PATCH');
    assert.equal(server.requests[1]?.status, 200);
    assert.equal(computeStateHashHex(server.save), computeStateHashHex(next2));
  });

  test('网络在途期间外部原地修改 target，冻结快照仍准确落库且后续 PATCH 零 422', async () => {
    const save0 = createFreshSave(0, '在途隔离', 'F', '0001 源深镇', 'youyalu', '44556677');
    const server = new InMemoryBinarySaveServer(save0, 30);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 30);
    sync.markCloudLoaded(save0, 30, server.stateHashHex);

    const inflightObj: SaveSlot = {
      ...save0,
      pearls: save0.pearls + 100,
      party: save0.party.map(cloneSprite),
      updatedAt: '2026-12-28T00:15:00.000Z',
    };
    const gate = server.pauseNextPatch();
    const firstFlush = sync.flushSaveNow(inflightObj);
    await gate.reached;

    // 在首个 PATCH 悬空未返回时，外部直接原地篡改 inflightObj！
    inflightObj.pearls += 999;
    inflightObj.party[0]!.ivs.spd = 31;
    inflightObj.party[0]!.evs.spd = 60;
    inflightObj.updatedAt = '2026-12-28T00:15:05.000Z';

    gate.release();
    assert.equal(await firstFlush, true);
    assert.equal(server.save.pearls, save0.pearls + 100, '首次在途包应精确写入发送前冻结的快照');

    // 下一次把已修改的最新状态送上云：应基于首次真正落库的基线生成合法 delta，零 422
    const followUp: SaveSlot = { ...inflightObj, party: inflightObj.party.map(cloneSprite) };
    assert.equal(await sync.flushSaveNow(followUp), true);
    assert.equal(server.save.pearls, save0.pearls + 1099);
    assert.equal(server.save.party[0]!.ivs.spd, 31);
    assert.equal(server.save.party[0]!.evs.spd, 60);
    assert.equal(server.requests.length, 2);
    assert.ok(server.requests.every((r) => r.method === 'PATCH' && r.status === 200));
  });

  test('adoptServerVersion 与 resolveConflictUseServer 写入的基线同样强隔离', async () => {
    const save0 = createFreshSave(0, '冲突采纳', 'M', '0001 源深镇', 'huoxintu', '55667788');
    const server = new InMemoryBinarySaveServer(save0, 40);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 39);

    // 1. adoptServerVersion(syncedSave, serverHash) 后原地改 syncedSave
    const adopted = structuredClone(save0);
    assert.equal(sync.adoptServerVersion(0, 40, adopted, server.stateHashHex), true);
    adopted.party[0]!.ivs.atk = 30;
    adopted.updatedAt = '2026-12-28T00:20:00.000Z';
    const afterAdopt: SaveSlot = { ...adopted, party: adopted.party.map(cloneSprite) };
    assert.equal(await sync.flushSaveNow(afterAdopt), true);
    assert.equal(server.requests.at(-1)?.method, 'PATCH');
    assert.equal(server.requests.at(-1)?.status, 200);
    assert.equal(server.save.party[0]!.ivs.atk, 30);

    // 2. 409 冲突 -> resolveConflictUseServer -> 原地改返回的 serverSave -> PATCH 仍 200
    const cloudAhead = structuredClone(server.save);
    cloudAhead.pearls += 888;
    cloudAhead.updatedAt = '2026-12-28T00:21:00.000Z';
    server.save = structuredClone(cloudAhead);
    server.version = 42;
    server.forceNextConflict = { serverVersion: 42, serverSave: cloudAhead };

    const staleLocal: SaveSlot = {
      ...afterAdopt,
      pearls: afterAdopt.pearls + 1,
      updatedAt: '2026-12-28T00:21:01.000Z',
    };
    assert.equal(await sync.flushSaveNow(staleLocal), false);
    assert.equal(sync.hasConflict(0), true);

    const picked = sync.resolveConflictUseServer();
    assert.ok(picked);
    assert.equal(sync.hasConflict(0), false);
    // 直接原地改写返回的 picked 对象
    picked.party[0]!.evs.hp = 80;
    picked.updatedAt = '2026-12-28T00:22:00.000Z';
    const nextAfterResolve: SaveSlot = { ...picked, party: picked.party.map(cloneSprite) };
    assert.equal(await sync.flushSaveNow(nextAfterResolve), true);
    assert.equal(server.requests.at(-1)?.method, 'PATCH');
    assert.equal(server.requests.at(-1)?.status, 200);
    assert.equal(server.save.party[0]!.evs.hp, 80);
  });

  test('合法分歧触发 422 时仍保留清基线 + PUT SNJW 自动兜底且后续恢复 PATCH 200', async () => {
    const save0 = createFreshSave(0, '兜底校验', 'M', '0001 源深镇', 'huoxintu', '66778899');
    const server = new InMemoryBinarySaveServer(save0, 50);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 50);
    sync.markCloudLoaded(save0, 50, server.stateHashHex);

    server.forceNextPatch422 = true;
    const s1: SaveSlot = {
      ...save0,
      pearls: save0.pearls + 50,
      updatedAt: '2026-12-28T00:25:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s1), true);
    assert.deepEqual(
      server.requests.map((r) => `${r.method}:${r.status}`),
      ['PATCH:422', 'PUT:200'],
    );
    assert.equal(server.save.pearls, save0.pearls + 50);

    // 兜底完成后，基线已重建，下一次保存恢复 PATCH 200
    const s2: SaveSlot = {
      ...s1,
      pearls: s1.pearls + 25,
      updatedAt: '2026-12-28T00:26:00.000Z',
    };
    assert.equal(await sync.flushSaveNow(s2), true);
    assert.deepEqual(
      server.requests.map((r) => `${r.method}:${r.status}`),
      ['PATCH:422', 'PUT:200', 'PATCH:200'],
    );
    assert.equal(server.save.pearls, save0.pearls + 75);
  });
});

describe('L1：旧版 v0.8.0 (0344f12) 存档兼容、静态守卫与大存档深拷贝性能', () => {
  test('旧版 v0.8.0 格式存档经迁移、多轮进化/升级/回血 PATCH 同步并重加载后数据 100% 一致', async () => {
    const rawV080 = createFreshSave(0, '老服训练师', 'F', '0001 源深镇', 'boboxiong', '77889900');
    // 模拟 v0.8.0 (0344f12) 典型线上存档：无 v4、无 rf、旧 v3 缺可选字段
    delete rawV080.v4;
    if (rawV080.v3) {
      delete rawV080.v3.billBlessingDay;
      delete rawV080.v3.dragonOrbClaimedCount;
    }
    const lead = createSpriteInstance('bonaxiong', 32, { isStarter: true, crownTarget: 4 });
    delete lead.rf;
    lead.hp = Math.max(1, lead.hp - 15);
    lead.skillPps[lead.skillIds[0]!] = 3;
    const bench = createSpriteInstance('huobaotu', 48, { crownTarget: 3, friendship: 5 });
    delete bench.rf;
    rawV080.party = [lead, bench];
    rawV080.followUid = lead.uid;

    const hydrated = ensureV3State(rawV080);
    const server = new InMemoryBinarySaveServer(hydrated, 100);
    restoreFetchFn = server.installFetch();

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 100);
    sync.markCloudLoaded(hydrated, 100, server.stateHashHex);

    // 轮次 1：常规进化 + 回血
    const p1 = hydrated.party.map(cloneSprite);
    evolveSprite(p1[0]!, 'liebowang');
    healParty(p1);
    const step1: SaveSlot = { ...hydrated, party: p1, updatedAt: '2026-12-28T00:30:00.000Z' };
    assert.equal(await sync.flushSaveNow(step1), true);

    // 轮次 2：特训努力值 + 升级 + 满亲密超进化
    const p2 = step1.party.map(cloneSprite);
    applyEv(p2[0]!, 'spatk', 24);
    addExp(p2[1]!, 4000);
    evolveSprite(p2[1]!, 'yanjingtu');
    const step2: SaveSlot = { ...step1, party: p2, updatedAt: '2026-12-28T00:31:00.000Z' };
    assert.equal(await sync.flushSaveNow(step2), true);

    assert.ok(server.requests.every((r) => r.method === 'PATCH' && r.status === 200));

    // 模拟服务端落盘快照（SNJW）并重新加载还原
    const persistedFrame = await encodeSnapshotAsync(server.save);
    const reloaded = ensureV3State((await decodeSnapshotAsync(persistedFrame.frame)).save);
    assert.equal(computeStateHashHex(reloaded), computeStateHashHex(step2));
    assert.equal(reloaded.party[0]?.speciesId, 'liebowang');
    assert.equal(reloaded.party[0]?.evs.spatk, 24);
    assert.equal(reloaded.party[1]?.speciesId, 'yanjingtu');
    assert.equal(reloaded.party[1]?.isShiny, true);
    assert.equal(reloaded.party[1]?.crownGrade, 5);
  });

  test('静态防回归守卫：src/App.tsx 中不存在浅拷贝精灵后调用原地变更函数', () => {
    const appSrc = readFileSync(resolve(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.doesNotMatch(
      appSrc,
      /const\s+(?:copy|preview)\s*=\s*\{\s*\.\.\.(?:p|inst|target)\s*\}\s*;\s*(?:\r?\n\s*[^\n]*){0,2}\b(?:evolveSprite|addExp|healParty|applyEv)\s*\(/,
      'src/App.tsx 不得浅拷贝精灵对象后调用 evolveSprite/addExp/healParty/applyEv',
    );
    assert.doesNotMatch(
      appSrc,
      /(?:party|storage|updatedParty)\.map\(\s*\(?\s*p\s*\)?\s*=>\s*\(\s*\{\s*\.\.\.p\s*\}\s*\)\s*\)/,
      'src/App.tsx 不得以 ({ ...p }) 浅拷贝 party/storage 精灵列表',
    );
  });

  test('大存档基线深拷贝性能守卫（~1.1MB / 220+ 精灵）稳定快速且零共享引用', () => {
    const big = createDemoMemorySave(0);
    const pool = ['huobaotu', 'caojingshou', 'shuijingxiong', 'feifeiwang', 'ciligange', 'zhenyagusi'];
    while (big.storage.length < 220) {
      const pet = createSpriteInstance(pool[big.storage.length % pool.length]!, 55 + (big.storage.length % 40), {
        crownTarget: (((big.storage.length % 5) + 1) as 1 | 2 | 3 | 4 | 5),
      });
      pet.uid = `store_${big.storage.length}`;
      big.storage.push(pet);
    }
    for (let i = 0; i < 1200; i += 1) {
      big.flags[`bench_flag_${i}`] = `v_${i}_${'x'.repeat(800)}`;
    }
    const byteLen = Buffer.byteLength(JSON.stringify(big), 'utf8');
    assert.ok(byteLen >= 1_100_000, `测试档应 >= 1.1 MB，实测 ${byteLen}B`);

    // warmup
    cloneSaveSnapshot(big);
    const samples: number[] = [];
    let lastClone: SaveSlot | null = null;
    for (let i = 0; i < 15; i += 1) {
      const t0 = performance.now();
      lastClone = cloneSaveSnapshot(big);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const medianMs = samples[Math.floor(samples.length / 2)]!;
    assert.ok(lastClone);
    assert.notEqual(lastClone.party[0]?.ivs, big.party[0]?.ivs);
    assert.notEqual(lastClone.storage[219]?.skillPps, big.storage[219]?.skillPps);
    assert.equal(computeStateHashHex(lastClone), computeStateHashHex(big));
    assert.ok(medianMs < 20, `1.1MB 大档深拷贝中位数应远低于 20ms，实测 ${medianMs.toFixed(2)}ms`);
  });
});
