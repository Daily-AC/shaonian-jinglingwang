/**
 * L1：存档冲突、选服缓存引用、跨槽/跨账号隔离与防静默覆写回归测试。
 *
 * 覆盖线上真实故障与举一反三排查出的同类缺陷：
 * 1. 选角冲突进入选服页后点击「加载最新进度」再进服：绝不能读取旧的 pendingLoadedSaveRef 把旧档写回云端；
 * 2. 预加载异步窗口内解决冲突 / 会话冻结 / 退回登录页：onReady 必须按实时状态收口，绝不落盘旧闭包快照；
 * 3. raiseConflict 不得把旧本地存档标成 serverVersion，也不得污染 localStorage pendingSync；
 * 4. resolveConflictUseServer 必须抬高 slotGen 并标记已确认，冲突前的旧快照对象绝不能借用 serverVersion；
 * 5. 从选服页返回选角页（dismissConflict）后切换其它槽位不串槽，切回原槽仍能继续对账；
 * 6. 401 会话过期 / 切换账号 / clearUserLocalCache / syncDeleteSlot / syncCreateSlot 不泄漏脏快照或幽灵 pendingSync；
 * 7. keepalive 收到 409 立即进入冲突态；reset 后慢回包不污染新会话；
 * 8. adoptServerVersion 拒绝冻结态、冲突态及版本号跳号（> prev + 1）采纳。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { once } from 'node:events';
import { parentPort, Worker, workerData } from 'node:worker_threads';

import type { SaveSlot } from '../../src/data/types.ts';
import { ApiError } from '../../src/engine/api.ts';
import {
  clearUserLocalCache,
  createFreshSave,
  loadSaveStore,
  SAVE_STORAGE_KEY,
  saveSlot,
} from '../../src/engine/save.ts';
import {
  createPendingSyncStore,
  decideSlotLoad,
  readPendingSync,
} from '../../src/engine/pendingSync.ts';
import {
  SAVE_SYNC_DEBOUNCE_MS,
  SaveSyncManager,
} from '../../src/engine/saveSync.ts';
import {
  applyConflictResolutionUseServer,
  applyLoadedSlotToSync,
  finalizeServerConfirmOnReady,
  prepareServerConfirmSave,
} from '../../src/engine/slotEntryFlow.ts';

function makeSaveWithPets(
  slot: 0 | 1 | 2,
  storageCount: number,
  opts?: { pearls?: number; serverName?: string; updatedAt?: string },
): SaveSlot {
  const s = createFreshSave(
    slot,
    '安',
    'M',
    opts?.serverName ?? '0001 源深镇',
    'huoxintu',
    '13280524',
  );
  const template = s.party[0];
  assert.ok(template);
  s.storage = Array.from({ length: storageCount }, (_, i) => ({
    ...template,
    uid: `pet_${slot}_${i}`,
    isStarter: false,
  }));
  if (opts?.pearls !== undefined) s.pearls = opts.pearls;
  if (opts?.updatedAt !== undefined) s.updatedAt = opts.updatedAt;
  return s;
}

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

async function decodeJsonBody(
  init: RequestInit | undefined,
): Promise<{ expectedVersion?: number; save?: SaveSlot }> {
  const raw = init?.body;
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    return JSON.parse(raw) as { expectedVersion?: number; save?: SaveSlot };
  }
  const enc = new Headers(init?.headers ?? {}).get('content-encoding');
  const buf = Buffer.from(await new Response(raw as BodyInit).arrayBuffer());
  const text = enc === 'gzip' ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
  return JSON.parse(text) as { expectedVersion?: number; save?: SaveSlot };
}

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// Each scenario has its own worker. Send the first failure before a drain or
// cleanup can stall, even when the transport catches the error internally.
let firstFailure: Error | undefined;
const asError = (cause: unknown) => cause instanceof Error ? cause : new Error(String(cause));

function reportFailure(cause: unknown) {
  const error = asError(cause);
  if (firstFailure === error) return;
  firstFailure ??= error;
  if (error instanceof ApiError) error.message = `HTTP ${error.status} ${error.code}: ${error.message}`;
  // Structured cloning retains the stack and diff but drops an assertion's code.
  const code = error instanceof assert.AssertionError ? error.code : undefined;
  parentPort!.postMessage({ error, name: error.name, code });
}

// A PUT can still be compressing. Observe fetch, the transition, and delivery separately.
function holdPut(expectedVersion: number, updatedAt: string) {
  let notify!: (request: RequestInit) => void;
  let resume!: () => void;
  const started = new Promise<RequestInit>((resolve) => { notify = resolve; });
  const released = new Promise<void>((resolve) => { resume = resolve; });
  const order: string[] = [];
  const response = json(200, { ok: true, version: expectedVersion + 1, updatedAt });
  const read = mock.method(response, 'json');
  function release() {
    order.push('release');
    resume();
  }
  return {
    async reply(init: RequestInit = {}) {
      order.push(init.method ?? 'GET');
      notify(init);
      await released;
      order.push('reply');
      return response;
    },
    async beforeReply(saving: Promise<boolean>, action: () => void | Promise<void>) {
      const flush = saving.then((ok) => {
        order.push('settled');
        return ok;
      });
      try {
        const first = await Promise.race([started, flush]);
        assert.ok(typeof first === 'object', '保存未发出 PUT 就结束了');
        assert.equal(first.method, 'PUT');
        assert.equal((await decodeJsonBody(first)).expectedVersion, expectedVersion);
        await action();
        order.push('ready');
      } catch (error) {
        reportFailure(error);
        throw error;
      } finally {
        release();
        await flush;
      }
      assert.deepEqual(order, ['PUT', 'ready', 'release', 'reply', 'settled']);
      assert.equal(read.mock.callCount(), 1, '旧响应必须实际送达');
      await read.mock.calls[0].result;
    },
  };
}

// A transport or a compression stream may never settle and need not support abort.
// Keep each transport in its own event loop, with a real deadline outside its fake clock.
type SaveScenario = 'loadCloud' | 'staleSave' | 'switchSlot' | 'unauthorized'
  | 'deleteSlot' | 'conflict' | 'reset' | 'world';

async function runIsolated(name: SaveScenario) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { saveScenario: name } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let completed = false;
  const observed: Error[] = [];
  const failures: Error[] = [];
  worker.on('message', (message) => {
    if (message === 'done') completed = true;
    else if (message?.error instanceof Error) {
      observed.push(Object.assign(message.error, { name: message.name, code: message.code }));
    }
  });
  try {
    const [code] = await Promise.race([
      once(worker, 'exit'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('存档场景超时: ' + name)), 3000);
      }),
    ]);
    assert.equal(code, 0);
    assert.ok(completed, '存档场景提前退出: ' + name);
  } catch (error) {
    failures.push(asError(error));
  } finally {
    clearTimeout(timer);
    await worker.terminate().catch((error) => failures.push(asError(error)));
  }
  // Keep the native assertion details if the same failure also reached the runner.
  const first = observed[0] ?? failures[0];
  if (first) {
    const primary = failures.find((e) => e.name === first.name && e.message === first.message) ?? first;
    const notes = new Set([...observed, ...failures].map((e) => e.message));
    notes.delete(first.message);
    for (const note of notes) {
      primary.message += `\n后续错误（${name}）: ${note}`;
    }
    throw primary;
  }
}

// Keep the mock installed until even work started by a timer has drained.
async function waitForIdle() {
  parentPort!.unref();
  await once(process, 'beforeExit');
}

async function saveConflictTests(scenario?: SaveScenario) {
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;
  let origWindow: unknown;
  let origFetch: typeof fetch;
  let ls: MemoryStorage;

  function setup() {
    hadWindow = 'window' in g;
    origWindow = g.window;
    origFetch = globalThis.fetch;
    ls = new MemoryStorage();
    g.window = {
      localStorage: ls,
      // Follow mock.timers even when the clock is installed after beforeEach.
      get setTimeout() { return globalThis.setTimeout; },
      get clearTimeout() { return globalThis.clearTimeout; },
    };
  }

  function cleanup() {
    mock.reset();
    globalThis.fetch = origFetch;
    if (hadWindow) g.window = origWindow;
    else delete g.window;
  }

  if (scenario) {
    const sync = new SaveSyncManager();
    parentPort!.ref();
    setup();
    try {
      const checks = { loadCloud, staleSave, switchSlot, unauthorized, deleteSlot, conflict, reset, world };
      await checks[scenario](sync);
    } catch (error) {
      reportFailure(error);
    } finally {
      try {
        sync.destroy();
      } catch (error) {
        reportFailure(error);
      }
      cleanup();
      parentPort!.unref();
    }
    if (firstFailure) throw firstFailure;
    parentPort!.postMessage('done');
    return;
  }

  beforeEach(setup);
  afterEach(cleanup);

  test('线上故障复现：选角冲突后在选服页点击「加载最新进度」再进服，加载 778 只云端档且不覆写云端', () =>
    runIsolated('loadCloud'));

  async function loadCloud(sync: SaveSyncManager) {
    const uid = 94;
    const local768 = makeSaveWithPets(0, 768, {
      pearls: 4833,
      serverName: '0001 源深镇',
      updatedAt: '2026-12-09T11:30:00.000Z',
    });
    const cloud778 = makeSaveWithPets(0, 778, {
      pearls: 4833,
      serverName: '0002 阳光岛',
      updatedAt: '2026-12-09T11:45:00.000Z',
    });

    // 模拟断网残留：本地存着 768 只的旧档，pendingSync 记录基于 v2714
    saveSlot(local768, uid);
    createPendingSyncStore(uid).mark(0, 2714);

    const puts: Array<{ expectedVersion?: number; storageLen?: number }> = [];
    let cloudVersion = 2715;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = await decodeJsonBody(init);
      puts.push({
        expectedVersion: body.expectedVersion,
        storageLen: body.save?.storage.length,
      });
      if (body.expectedVersion !== cloudVersion) {
        return json(409, {
          error: 'VERSION_CONFLICT',
          serverVersion: cloudVersion,
          updatedAt: cloud778.updatedAt,
          save: cloud778,
        });
      }
      cloudVersion += 1;
      return json(200, { ok: true, version: cloudVersion, updatedAt: '2026-12-09T11:50:00.000Z' });
    }) as typeof fetch;

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));

    // Step 1: 选角加载槽 0（云端已人工恢复到 v2715）
    const loaded = applyLoadedSlotToSync({
      slotIndex: 0,
      cloudVersion: 2715,
      cloudUpdatedAt: cloud778.updatedAt,
      cloudSaveRaw: cloud778,
      localSlot: loadSaveStore(uid).slots[0],
      pending: readPendingSync(uid)['0'],
      saveSync: sync,
      clearPending: (slot) => createPendingSyncStore(uid).clear(slot),
    });
    assert.equal(loaded.decision, 'conflict');
    assert.equal(sync.getSnapshot().status, 'conflict');
    assert.equal(sync.getSnapshot().versions[0], 2714, '冲突期间绝不能把本地版本写成 2715');
    assert.equal(readPendingSync(uid)['0']?.base, 2714, 'pendingSync 基准版本保持 2714');

    let pendingLoadedSave: SaveSlot | null = loaded.hydrated;
    let pendingServer = loaded.serverName;
    assert.equal(pendingLoadedSave.storage.length, 768);
    assert.equal(pendingServer, '0001 源深镇');

    // Step 2: 玩家在选服页点击顶部横幅「加载最新进度」
    const resolved = applyConflictResolutionUseServer({
      saveSync: sync,
      screen: 'server',
      pendingSlotIdx: 0,
      pendingIsNew: false,
      activeSave: null,
    });
    assert.ok(resolved);
    assert.equal(resolved.shouldUpdatePending, true);
    assert.equal(resolved.hydrated.storage.length, 778);
    assert.equal(resolved.serverName, '0002 阳光岛');
    assert.equal(sync.hasConflict(), false);
    assert.equal(sync.getSnapshot().versions[0], 2715);
    assert.equal(readPendingSync(uid)['0'], undefined, '采用云端后 pendingSync 必须清掉');

    pendingLoadedSave = resolved.hydrated;
    pendingServer = resolved.serverName;
    saveSlot(resolved.hydrated, uid);

    // Step 3: 玩家在选服页点击「进入服务器」
    const prepared = prepareServerConfirmSave({
      pendingLoadedSave,
      fallbackStoreSlot: loadSaveStore(uid).slots[0],
      serverName: pendingServer,
      hasConflict: sync.hasConflict(0),
    });
    assert.ok(prepared);
    assert.equal(prepared.updated.storage.length, 778);
    assert.equal(prepared.changed, false, '未改服务器名且未跨日，不应产生无意义改动');
    assert.equal(prepared.shouldFlushCloud, false);

    const finalized = finalizeServerConfirmOnReady({
      sessionLocked: false,
      currentScreen: 'server',
      currentEpoch: 1,
      expectedEpoch: 1,
      pendingLoadedSave,
      fallbackStoreSlot: loadSaveStore(uid).slots[0],
      serverName: pendingServer,
      hasConflict: sync.hasConflict(0),
    });
    assert.ok(finalized);
    assert.equal(finalized.finalSave.storage.length, 778);

    // 刚加载完云端存档，关弹窗 flushIfDirty 不发多余 PUT
    assert.equal(await sync.flushIfDirty(finalized.finalSave), true);
    assert.equal(puts.length, 0);

    // 之后玩家正常游玩（珍珠变化），上传的必须是 778 只宠物 + expectedVersion 2715
    const afterPlay: SaveSlot = { ...finalized.finalSave, pearls: 4900 };
    assert.equal(await sync.flushSaveNow(afterPlay), true);
    assert.equal(puts.length, 1);
    assert.equal(puts[0]?.expectedVersion, 2715);
    assert.equal(puts[0]?.storageLen, 778);
  }

  test('同类回归：预加载异步窗口内点击「加载最新进度」，onReady 必须采用新云端存档而非旧闭包', () => {
    const local768 = makeSaveWithPets(0, 768, { serverName: '0001 源深镇' });
    const cloud778 = makeSaveWithPets(0, 778, { serverName: '0001 源深镇' });

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    const loaded = applyLoadedSlotToSync({
      slotIndex: 0,
      cloudVersion: 2715,
      cloudUpdatedAt: cloud778.updatedAt,
      cloudSaveRaw: cloud778,
      localSlot: local768,
      pending: { base: 2714 },
      saveSync: sync,
    });
    assert.equal(loaded.decision, 'conflict');

    let pendingLoadedSave: SaveSlot | null = loaded.hydrated;

    // 玩家未先点横幅，直接点「进入服务器」（选择 0003 阳光岛），触发异步预加载
    const prepared = prepareServerConfirmSave({
      pendingLoadedSave,
      fallbackStoreSlot: local768,
      serverName: '0003 阳光岛',
      hasConflict: sync.hasConflict(0),
    });
    assert.ok(prepared);
    assert.equal(prepared.shouldPersistLocal, false, '冲突未解决时不提前覆盖本地/云端');
    assert.equal(prepared.shouldFlushCloud, false);

    // 预加载进行到一半时，玩家点击「加载最新进度」
    const resolved = applyConflictResolutionUseServer({
      saveSync: sync,
      screen: 'server',
      pendingSlotIdx: 0,
      pendingIsNew: false,
      activeSave: null,
    });
    assert.ok(resolved);
    pendingLoadedSave = resolved.hydrated;

    // 预加载结束触发 onReady：必须读取实时 pendingLoadedSave（778 只）并套用玩家刚选的服务器名
    const finalized = finalizeServerConfirmOnReady({
      sessionLocked: false,
      currentScreen: 'server',
      currentEpoch: 5,
      expectedEpoch: 5,
      pendingLoadedSave,
      fallbackStoreSlot: local768,
      serverName: '0003 阳光岛',
      hasConflict: sync.hasConflict(0),
    });
    assert.ok(finalized);
    assert.equal(finalized.finalSave.storage.length, 778);
    assert.equal(finalized.finalSave.serverName, '0003 阳光岛');
    assert.equal(finalized.shouldFlushCloud, true);

    // 预加载期间若会话被顶号锁住、页面已切走或 epoch 变更，onReady 必须直接放弃
    assert.equal(
      finalizeServerConfirmOnReady({
        sessionLocked: true,
        currentScreen: 'server',
        currentEpoch: 5,
        expectedEpoch: 5,
        pendingLoadedSave,
        fallbackStoreSlot: local768,
        serverName: '0003 阳光岛',
        hasConflict: false,
      }),
      null,
    );
    assert.equal(
      finalizeServerConfirmOnReady({
        sessionLocked: false,
        currentScreen: 'login',
        currentEpoch: 5,
        expectedEpoch: 5,
        pendingLoadedSave,
        fallbackStoreSlot: local768,
        serverName: '0003 阳光岛',
        hasConflict: false,
      }),
      null,
    );
    assert.equal(
      finalizeServerConfirmOnReady({
        sessionLocked: false,
        currentScreen: 'server',
        currentEpoch: 6,
        expectedEpoch: 5,
        pendingLoadedSave,
        fallbackStoreSlot: local768,
        serverName: '0003 阳光岛',
        hasConflict: false,
      }),
      null,
    );
  });

  test('纵深防御：冲突解决后残留的旧快照对象仍带旧版本号（2714），无法借用 2715 静默覆写云端；冲突中 scheduleSave 也不污染 pendingSync', () =>
    runIsolated('staleSave'));

  async function staleSave(sync: SaveSyncManager) {
    const uid = 94;
    const local768 = makeSaveWithPets(0, 768, { updatedAt: '2026-12-09T11:30:00.000Z' });
    const cloud778 = makeSaveWithPets(0, 778, { updatedAt: '2026-12-09T11:45:00.000Z' });
    createPendingSyncStore(uid).mark(0, 2714);

    const sent: Array<{ expectedVersion?: number; storageLen?: number }> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = await decodeJsonBody(init);
      sent.push({ expectedVersion: body.expectedVersion, storageLen: body.save?.storage.length });
      if (body.expectedVersion !== 2715) {
        return json(409, {
          error: 'VERSION_CONFLICT',
          serverVersion: 2715,
          updatedAt: cloud778.updatedAt,
          save: cloud778,
        });
      }
      return json(200, { ok: true, version: 2716, updatedAt: '2026-12-09T12:00:00.000Z' });
    }) as typeof fetch;

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));

    // 即使调用方误先调用了 setSlotVersion(0, 2715)，raiseConflict 仍会防御性保护
    sync.setSlotVersion(0, 2715);
    sync.raiseConflict({
      slotIndex: 0,
      serverVersion: 2715,
      updatedAt: cloud778.updatedAt,
      serverSave: cloud778,
      localSave: local768,
      localBaseVersion: 2714,
    });

    // 冲突尚未解决期间，即使触发 scheduleSave（如自动计时器），pendingSync 仍必须维持 2714（不能被毒化成 2715！）
    const tickedLocal: SaveSlot = { ...local768, playSeconds: local768.playSeconds + 10 };
    sync.scheduleSave(tickedLocal, { lazy: true });
    assert.equal(readPendingSync(uid)['0']?.base, 2714);
    assert.equal(
      decideSlotLoad({ cloudVersion: 2715, pending: readPendingSync(uid)['0'], hasLocal: true }),
      'conflict',
    );

    // 解决冲突采用云端（内部 bumpSlotGen 并赋予 serverSave 最高已确认序号）
    assert.ok(sync.resolveConflictUseServer());
    assert.equal(sync.getSnapshot().versions[0], 2715);

    // 模拟外部代码意外还捏着冲突前的 local768 / tickedLocal 引用并试图强刷：
    // 由于已确认的 serverSave 序号严格高于旧快照，管理器直接丢弃旧快照，0 次 PUT 发出，绝不覆写云端！
    assert.equal(await sync.flushSaveNow(local768), true);
    assert.equal(await sync.flushSaveNow(tickedLocal), true);
    assert.equal(sent.length, 0, '冲突前的旧快照引用绝不能发往服务端覆写云端');

    // 另外验证直接 flushSaveNow（不经 scheduleSave，例如战斗结算/切图/泡汤）断网时也会写入 pendingSync
    const syncDirect = new SaveSyncManager();
    try {
      syncDirect.setEnabled(true);
      syncDirect.setPendingStore(createPendingSyncStore(uid));
      syncDirect.setSlotVersion(0, 2714);
      const battleReward = makeSaveWithPets(0, 769, { updatedAt: '2026-12-09T12:00:00.000Z' });
      assert.equal(await syncDirect.flushSaveNow(battleReward), false);
      assert.equal(readPendingSync(uid)['0']?.base, 2714, '直刷失败也必须保留 pendingSync 基准版本');
      assert.equal(sent[sent.length - 1]?.expectedVersion, 2714);
    } finally {
      syncDirect.destroy();
    }
  }

  test('同类回归：选服页返回选角页（dismissConflict）不阻塞其它槽位，且保留原槽待传标记供下次对账', () =>
    runIsolated('switchSlot'));

  async function switchSlot(sync: SaveSyncManager) {
    const uid = 94;
    const local0 = makeSaveWithPets(0, 768);
    const cloud0 = makeSaveWithPets(0, 778);
    const cloud1 = makeSaveWithPets(1, 12);
    createPendingSyncStore(uid).mark(0, 2714);

    const sentUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      sentUrls.push(typeof input === 'string' ? input : input.toString());
      return json(200, { ok: true, version: 4, updatedAt: '2026-12-09T12:00:00.000Z' });
    }) as typeof fetch;

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));

    // 选槽 0 冲突后点返回
    const load0 = applyLoadedSlotToSync({
      slotIndex: 0,
      cloudVersion: 2715,
      cloudUpdatedAt: cloud0.updatedAt,
      cloudSaveRaw: cloud0,
      localSlot: local0,
      pending: readPendingSync(uid)['0'],
      saveSync: sync,
    });
    assert.equal(load0.decision, 'conflict');
    assert.equal(sync.hasConflict(0), true);

    sync.dismissConflict(0);
    assert.equal(sync.hasConflict(), false);
    assert.equal(readPendingSync(uid)['0']?.base, 2714, '返回登录页必须保留槽 0 待传记录');

    // 改选槽 1：干净载入并正常保存，不受槽 0 冲突阻塞
    const load1 = applyLoadedSlotToSync({
      slotIndex: 1,
      cloudVersion: 3,
      cloudUpdatedAt: cloud1.updatedAt,
      cloudSaveRaw: cloud1,
      localSlot: null,
      pending: readPendingSync(uid)['1'],
      saveSync: sync,
      clearPending: (s) => createPendingSyncStore(uid).clear(s),
    });
    assert.equal(load1.decision, 'cloud');
    assert.equal(await sync.flushSaveNow({ ...load1.hydrated, pearls: 9999 }), true);
    assert.deepEqual(sentUrls, ['/api/save/1']);

    // 之后重新点回槽 0：仍能准确检测冲突
    const reload0 = applyLoadedSlotToSync({
      slotIndex: 0,
      cloudVersion: 2715,
      cloudUpdatedAt: cloud0.updatedAt,
      cloudSaveRaw: cloud0,
      localSlot: local0,
      pending: readPendingSync(uid)['0'],
      saveSync: sync,
    });
    assert.equal(reload0.decision, 'conflict');
  }

  test('同类回归：401 后不泄漏旧账号 dirtySlot 给新登录账号；clearUserLocalCache 同步清理 pendingSync', () =>
    runIsolated('unauthorized'));

  async function unauthorized(sync: SaveSyncManager) {
    const userA = 101;
    const userB = 202;
    const saveA = makeSaveWithPets(0, 50, { pearls: 1111 });
    const saveB = makeSaveWithPets(0, 3, { pearls: 2222 });
    saveSlot(saveA, userA);
    saveSlot(saveB, userB);
    ls.setItem(SAVE_STORAGE_KEY, JSON.stringify({ legacy: true }));

    const sent: Array<{ pearls?: number }> = [];
    let reply401 = true;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = await decodeJsonBody(init);
      sent.push({ pearls: body.save?.pearls });
      if (reply401) {
        return json(401, { error: 'UNAUTHORIZED', message: '请重新登录' });
      }
      return json(200, { ok: true, version: 2, updatedAt: '2026-12-09T12:00:00.000Z' });
    }) as typeof fetch;

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(userA));
    sync.setSlotVersion(0, 1);

    // 账号 A 保存遇到 401：localStorage 中保留 A 的待传标记，但内存 dirtySlot 必须清空
    assert.equal(await sync.flushSaveNow(saveA), false);
    assert.equal(readPendingSync(userA)['0']?.base, 1);

    // 模拟账号 B 登录（即便上层忘了 reset 就先切换 pendingStore + enabled，也绝不能污染账号 B）
    reply401 = false;
    sync.setPendingStore(createPendingSyncStore(userB));
    sync.setEnabled(true);
    assert.deepEqual(readPendingSync(userB), {}, '账号 A 的脏快照绝不能写入账号 B 的 pendingSync');
    assert.equal(await sync.flushIfDirty(), true);
    assert.equal(sent.length, 1, '账号 B 的 flushIfDirty 绝不能把账号 A 的存档发上云');

    // clearUserLocalCache(userA) 同时清理账号 A 的存档缓存与 pendingSync，不影响账号 B 与旧版迁移键
    createPendingSyncStore(userB).mark(0, 7);
    clearUserLocalCache(userA);
    assert.equal(loadSaveStore(userA).slots[0], null);
    assert.deepEqual(readPendingSync(userA), {});
    assert.equal(loadSaveStore(userB).slots[0]?.pearls, 2222);
    assert.equal(readPendingSync(userB)['0']?.base, 7);
    assert.ok(ls.getItem(SAVE_STORAGE_KEY), '绝不能误删旧版 snjlw_save_v1');

    // 不传 userId 时清理全部用户作用域缓存与 pendingSync，仍保留旧版键
    clearUserLocalCache();
    assert.equal(loadSaveStore(userB).slots[0], null);
    assert.deepEqual(readPendingSync(userB), {});
    assert.ok(ls.getItem(SAVE_STORAGE_KEY));
  }

  test('同类回归：syncDeleteSlot 清理 pendingSync 并挡住旧在途 PUT；syncCreateSlot 成功标已确认、401 关闭同步', () =>
    runIsolated('deleteSlot'));

  async function deleteSlot(sync: SaveSyncManager) {
    const uid = 303;
    let unauthorizedCount = 0;
    sync.setUnauthorizedHandler(() => {
      unauthorizedCount += 1;
    });
    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));
    sync.setSlotVersion(0, 5);

    const gate = holdPut(5, '2026-12-09T12:00:00.000Z');
    const methods: string[] = [];
    let nextStatus = 200;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      if (method === 'PUT' && methods.length === 1) {
        return gate.reply(init);
      }
      if (method === 'DELETE') {
        return json(200, { ok: true });
      }
      if (nextStatus === 401) {
        return json(401, { error: 'UNAUTHORIZED', message: '会话已失效' });
      }
      return json(200, { ok: true, version: 1, updatedAt: '2026-12-09T12:01:00.000Z' });
    }) as typeof fetch;

    // 发起一个慢 PUT（写入 pendingSync），在它回来前删除槽 0
    const stale = makeSaveWithPets(0, 10);
    sync.scheduleSave(stale);
    assert.equal(readPendingSync(uid)['0']?.base, 5);
    const inFlightPut = sync.flushSaveNow(stale);
    await gate.beforeReply(inFlightPut, async () => {
      assert.deepEqual(methods, ['PUT']);
      assert.equal(await sync.syncDeleteSlot(0), true);
      assert.deepEqual(methods, ['PUT', 'DELETE']);
      assert.deepEqual(readPendingSync(uid), {}, '删槽后必须清掉 pendingSync');
      assert.equal(sync.getSnapshot().versions[0], undefined);
    });

    // 旧在途 PUT 此时才返回 200：不能复活版本 6
    assert.equal(await inFlightPut, false);
    assert.deepEqual(methods, ['PUT', 'DELETE']);
    assert.equal(sync.getSnapshot().versions[0], undefined);
    assert.deepEqual(readPendingSync(uid), {}, '旧回包不能恢复待传标记');

    // 重建槽 0 成功：应标为已确认且 flushIfDirty 不重传
    createPendingSyncStore(uid).mark(0, null);
    const fresh = makeSaveWithPets(0, 0);
    const created = await sync.syncCreateSlot(0, fresh);
    assert.equal(created.ok, true);
    assert.deepEqual(readPendingSync(uid), {});
    const beforeFlush = methods.length;
    assert.equal(await sync.flushIfDirty(fresh), true);
    assert.equal(methods.length, beforeFlush, 'syncCreateSlot 成功后同一快照不应重传');

    // syncCreateSlot 遇到 401：必须关闭自动同步并触发 unauthorized 回调
    nextStatus = 401;
    const fresh1 = makeSaveWithPets(1, 0);
    const fail401 = await sync.syncCreateSlot(1, fresh1);
    assert.equal(fail401.ok, false);
    assert.equal(unauthorizedCount, 1);
    const after401Calls = methods.length;
    assert.equal(await sync.flushSaveNow(fresh1), false);
    await waitForIdle();
    assert.equal(methods.length, after401Calls, '401 后 enabled 已关闭，不能继续发 PUT');
  }

  test('同类回归：keepalive 收到 409 立即进入冲突态；reset 后旧在途请求回包不污染新会话', async () => {
    await runIsolated('conflict');
    await runIsolated('reset');
  });

  async function conflict(sync: SaveSyncManager) {
    const uid = 404;
    const cloudNew = makeSaveWithPets(0, 99, { updatedAt: '2026-12-09T12:05:00.000Z' });
    const localOld = makeSaveWithPets(0, 20, { updatedAt: '2026-12-09T12:00:00.000Z' });

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));
    sync.setSlotVersion(0, 10);

    // 1. keepalive 收到 409：立即进入 conflict，不吞掉错误
    const requests: RequestInit[] = [];
    const noRetry = () => `keepalive 409 进入冲突后不应再触发后续自动补传（${requests.at(-1)?.method ?? 'GET'}）`;
    const noFlush = '冲突后不得触发自动刷盘（flushSave）';
    function observeCall(count: number, reason: string) {
      if (firstFailure) return;
      // The runner rethrows this even if the event loop never becomes idle.
      // Throwing inside fetch would instead simulate a network failure.
      try {
        assert.equal(count, 1, reason);
      } catch (error) {
        reportFailure(error);
      }
    }
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(init ?? {});
      observeCall(requests.length, noRetry());
      return json(409, {
        error: 'VERSION_CONFLICT',
        serverVersion: 11,
        updatedAt: cloudNew.updatedAt,
        save: cloudNew,
      });
    }) as typeof fetch;

    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const timers = mock.fn(globalThis.setTimeout);
    globalThis.setTimeout = timers;
    const save = sync.flushSave.bind(sync);
    let attempts = 0;
    const flush = mock.method(sync, 'flushSave', (...args: Parameters<typeof save>) => {
      observeCall(++attempts, noFlush);
      return save(...args);
    });
    sync.scheduleSave(localOld);
    assert.equal(sync.flushOnUnload(localOld), true);
    assert.equal(flush.mock.callCount(), 1);
    assert.equal(await flush.mock.calls[0].result, false);
    const [unloadRequest] = requests;
    assert.equal((await decodeJsonBody(unloadRequest)).expectedVersion, 10);
    assert.equal(unloadRequest?.method, 'PUT');
    assert.equal(unloadRequest?.keepalive, true);
    assert.equal(sync.getSnapshot().status, 'conflict');
    assert.equal(sync.getSnapshot().conflict?.serverVersion, 11);
    // A callback can arm another timer inside tick. Don't discard it on reset.
    let scheduled = timers.mock.callCount();
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS * 5);
    while (timers.mock.callCount() > scheduled) {
      scheduled = timers.mock.callCount();
      mock.timers.runAll();
    }
    mock.timers.reset();
    await waitForIdle();
    assert.equal(flush.mock.callCount(), 1, noFlush);
    assert.equal(requests.length, 1, noRetry());
    assert.equal(sync.getSnapshot().status, 'conflict');
  }

  async function reset(sync2: SaveSyncManager) {
    // 2. reset() 之后旧在途请求才返回 200：绝不能污染新会话的版本与状态
    sync2.setEnabled(true);
    sync2.setSlotVersion(0, 1);
    const gate = holdPut(1, '2026-12-09T12:10:00.000Z');
    const put = mock.fn((_input: RequestInfo | URL, init?: RequestInit) => gate.reply(init));
    globalThis.fetch = put;

    const oldFlush = sync2.flushSaveNow(makeSaveWithPets(0, 1));
    await gate.beforeReply(oldFlush, () => {
      // 退出登录并切到新会话（槽 0 版本为 50）
      sync2.reset();
      sync2.setEnabled(true);
      sync2.setSlotVersion(0, 50);
    });
    assert.equal(await oldFlush, false);
    await waitForIdle();
    assert.equal(put.mock.callCount(), 1);
    assert.equal(put.mock.calls[0].arguments[0], '/api/save/0');
    assert.notEqual(put.mock.calls[0].arguments[1]?.keepalive, true);
    assert.equal(sync2.getSnapshot().versions[0], 50, '旧会话回包绝不能把新会话版本改回 2');
  }

  test('同类回归：adoptServerVersion 放行连续 +1，拒绝跳号 (> prev+1)、冲突态和冻结态', () => {
    const uid = 505;
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));
    sync.setSlotVersion(0, 10);

    // 连续 +1（正常邮件领奖）应采纳并标为已确认
    const s11 = makeSaveWithPets(0, 5, { pearls: 3000 });
    assert.equal(sync.adoptServerVersion(0, 11, s11), true);
    assert.equal(sync.getSnapshot().versions[0], 11);

    // 跳号（客户端在 11，服务端跳到 13，说明中间 12 有别处改动）：必须拒绝采纳，保持 11 让下次同步安全触发 409
    const s13 = makeSaveWithPets(0, 5, { pearls: 4000 });
    assert.equal(sync.adoptServerVersion(0, 13, s13), false);
    assert.equal(sync.getSnapshot().versions[0], 11);

    // 冲突态下拒绝采纳，防止把冲突槽位版本抬高或毒化 pendingSync
    createPendingSyncStore(uid).mark(0, 11);
    sync.raiseConflict({
      slotIndex: 0,
      serverVersion: 12,
      updatedAt: '2026-12-09T12:20:00.000Z',
      serverSave: makeSaveWithPets(0, 99),
      localSave: s11,
      localBaseVersion: 11,
    });
    assert.equal(sync.adoptServerVersion(0, 12, s11), false);
    assert.equal(sync.getSnapshot().versions[0], 11);
    assert.equal(readPendingSync(uid)['0']?.base, 11);

    // 冻结态下拒绝采纳
    sync.freeze('TAB_SUPERSEDED');
    assert.equal(sync.adoptServerVersion(0, 12, s11), false);
  });

  test('同类回归：世界内解决冲突需重置战斗/对话等瞬态 UI；raiseConflict 未传 localBaseVersion 时亦拒绝继承 serverVersion', () =>
    runIsolated('world'));

  async function world(sync: SaveSyncManager) {
    const uid = 606;
    const local768 = makeSaveWithPets(0, 768, { updatedAt: '2026-12-09T11:30:00.000Z' });
    const cloud778 = makeSaveWithPets(0, 778, { updatedAt: '2026-12-09T11:45:00.000Z' });
    createPendingSyncStore(uid).mark(0, 2714);

    const sent: Array<{ expectedVersion?: number }> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = await decodeJsonBody(init);
      sent.push({ expectedVersion: body.expectedVersion });
      return json(409, {
        error: 'VERSION_CONFLICT',
        serverVersion: 2715,
        updatedAt: cloud778.updatedAt,
        save: cloud778,
      });
    }) as typeof fetch;

    sync.setEnabled(true);
    sync.setPendingStore(createPendingSyncStore(uid));

    // 即使调用方先误设版本为 2715 且未传 localBaseVersion，raiseConflict 也必须剥离 2715
    sync.setSlotVersion(0, 2715);
    sync.raiseConflict({
      slotIndex: 0,
      serverVersion: 2715,
      updatedAt: cloud778.updatedAt,
      serverSave: cloud778,
      localSave: local768,
    });
    assert.equal(sync.getSnapshot().versions[0], undefined);
    sync.scheduleSave({ ...local768, playSeconds: local768.playSeconds + 10 }, { lazy: true });
    assert.notEqual(readPendingSync(uid)['0']?.base, 2715);

    // 在世界内解决冲突：通知关闭进行中的战斗/对话，并更新世界 activeSave
    const resolved = applyConflictResolutionUseServer({
      saveSync: sync,
      screen: 'world',
      pendingSlotIdx: 1,
      pendingIsNew: false,
      activeSave: local768,
    });
    assert.ok(resolved);
    assert.equal(resolved.shouldUpdatePending, false, 'pendingSlotIdx 指向槽 1，不应误改槽 1 挂起存档');
    assert.equal(resolved.shouldUpdateActiveSave, true);
    assert.equal(resolved.shouldResetTransientWorldUi, true);
    assert.equal(resolved.hydrated.storage.length, 778);

    // 旧快照即使被强刷也会被直接丢弃（0 次 PUT），绝不可能借用 2715 覆写云端
    assert.equal(await sync.flushSaveNow(local768), true);
    assert.equal(sent.length, 0);
  }
}

if (workerData?.saveScenario && parentPort) {
  await saveConflictTests(workerData.saveScenario);
} else {
  describe('L1 存档冲突防覆写与同类安全边界回归', () => saveConflictTests());
}
