import type { SaveSlot } from '../data/types.ts';
import { decideSlotLoad, type PendingSyncInfo } from './pendingSync.ts';
import {
  ensureV3State,
  refreshDailyIfNeeded,
  sanitizeStarterFlags,
  SAVE_VERSION,
  type SaveStore,
} from './save.ts';
import type { SaveSyncManager } from './saveSync.ts';

export const DEFAULT_SERVER_NAME = '0001 源深镇';
const LAST_SLOT_PREF_PREFIX = 'snjlw_ui_last_slot:u_';

function getUiStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 仅记住上次点击的槽位编号（纯 UI 偏好，不存任何游戏进度） */
export function readLastSlotPref(userId?: number | null): 0 | 1 | 2 | null {
  if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) return null;
  const ls = getUiStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(`${LAST_SLOT_PREF_PREFIX}${userId}`);
    if (raw === '0') return 0;
    if (raw === '1') return 1;
    if (raw === '2') return 2;
    return null;
  } catch {
    return null;
  }
}

export function writeLastSlotPref(slotIndex: 0 | 1 | 2 | null, userId?: number | null): void {
  if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) return;
  const ls = getUiStorage();
  if (!ls) return;
  try {
    const key = `${LAST_SLOT_PREF_PREFIX}${userId}`;
    if (slotIndex === null) ls.removeItem(key);
    else ls.setItem(key, String(slotIndex));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLastSlotPref(userId?: number | null): void {
  writeLastSlotPref(null, userId);
}

/** 创建纯内存 3 槽容器（绝不读取或写入 localStorage 业务存档） */
export function createEmptyMemoryStore(lastSlotIndex: 0 | 1 | 2 | null = null): SaveStore {
  return {
    version: SAVE_VERSION,
    lastSlotIndex,
    slots: [null, null, null],
  };
}

/** 仅更新当前会话内存中的槽位副本，同步修正主宠标记，绝不落盘 localStorage */
export function putSlotInMemoryStore(prev: SaveStore, slot: SaveSlot): SaveStore {
  const { party, storage } = sanitizeStarterFlags(
    Array.isArray(slot.party) ? slot.party : [],
    Array.isArray(slot.storage) ? slot.storage : [],
    slot.starterId,
  );
  const normalized: SaveSlot = {
    ...slot,
    party,
    storage,
    version: SAVE_VERSION,
  };
  const nextSlots: [SaveSlot | null, SaveSlot | null, SaveSlot | null] = [
    prev.slots[0],
    prev.slots[1],
    prev.slots[2],
  ];
  nextSlots[slot.slotIndex] = normalized;
  return {
    version: SAVE_VERSION,
    lastSlotIndex: slot.slotIndex,
    slots: nextSlots,
  };
}

/** 仅清理当前会话内存中的指定槽位，绝不操作 localStorage */
export function removeSlotFromMemoryStore(prev: SaveStore, slotIndex: 0 | 1 | 2): SaveStore {
  const nextSlots: [SaveSlot | null, SaveSlot | null, SaveSlot | null] = [
    prev.slots[0],
    prev.slots[1],
    prev.slots[2],
  ];
  nextSlots[slotIndex] = null;
  const nextLast =
    prev.lastSlotIndex === slotIndex
      ? nextSlots[0]
        ? 0
        : nextSlots[1]
          ? 1
          : nextSlots[2]
            ? 2
            : null
      : prev.lastSlotIndex;
  return {
    version: SAVE_VERSION,
    lastSlotIndex: nextLast,
    slots: nextSlots,
  };
}

export interface ApplyCloudSlotArgs {
  slotIndex: 0 | 1 | 2;
  cloudVersion: number;
  cloudSaveRaw: SaveSlot;
  cloudStateHash?: string;
  saveSync: SaveSyncManager;
}

export interface ApplyCloudSlotResult {
  hydrated: SaveSlot;
  cloudSave: SaveSlot;
  serverName: string;
}

/**
 * 纯云端唯一真源选角加载：
 * - 永远以服务端返回存档为唯一真相，彻底忽略 localStorage 旧缓存与 pendingSync；
 * - 选服页不再产生任何本地旧档冲突横幅；
 * - 若未发生跨日重置，立刻标为已确认，避免刚进世界就触发多余 PUT。
 */
export function applyCloudSlotToSync(args: ApplyCloudSlotArgs): ApplyCloudSlotResult {
  const { slotIndex, cloudVersion, cloudSaveRaw, cloudStateHash, saveSync } = args;
  const cloudSave = ensureV3State(cloudSaveRaw);
  const hydrated = refreshDailyIfNeeded(cloudSave);

  saveSync.dismissConflict();
  saveSync.setSlotVersion(slotIndex, cloudVersion);
  if (cloudStateHash && typeof saveSync.markCloudLoaded === 'function') {
    saveSync.markCloudLoaded(cloudSaveRaw, cloudVersion, cloudStateHash);
  }
  if (hydrated.daily.dateKey === cloudSave.daily.dateKey) {
    saveSync.markLoadedClean(hydrated);
  }

  return {
    hydrated,
    cloudSave,
    serverName: hydrated.serverName || DEFAULT_SERVER_NAME,
  };
}

export interface ApplyLoadedSlotArgs {
  slotIndex: 0 | 1 | 2;
  cloudVersion: number;
  cloudUpdatedAt: string;
  cloudSaveRaw: SaveSlot;
  localSlot: SaveSlot | null;
  pending: PendingSyncInfo | undefined;
  saveSync: SaveSyncManager;
  clearPending?: (slot: 0 | 1 | 2) => void;
}

export interface ApplyLoadedSlotResult {
  decision: 'cloud' | 'local' | 'conflict';
  hydrated: SaveSlot;
  cloudSave: SaveSlot;
  serverName: string;
}

/**
 * 选角拉取云端存档后的统一对账：
 * - 'cloud'：直接采用云端并设置云版本号，若未发生跨日刷新则标为已确认，清掉待传记录；
 * - 'local'：云端未变，采用本地未传进度并按云版本号排队补传；
 * - 'conflict'：云端已在别处推进，绝不把本地旧存档标成 cloudVersion，仅挂起冲突并保留 localBaseVersion。
 */
export function applyLoadedSlotToSync(args: ApplyLoadedSlotArgs): ApplyLoadedSlotResult {
  const {
    slotIndex,
    cloudVersion,
    cloudUpdatedAt,
    cloudSaveRaw,
    localSlot,
    pending,
    saveSync,
    clearPending,
  } = args;

  const decision = decideSlotLoad({
    cloudVersion,
    pending,
    hasLocal: Boolean(localSlot),
  });
  const cloudSave = ensureV3State(cloudSaveRaw);
  const candidate = decision !== 'cloud' && localSlot ? ensureV3State(localSlot) : cloudSave;
  const hydrated = refreshDailyIfNeeded(candidate);

  // 先清掉别的槽位可能残留的冲突展示，避免串槽
  saveSync.dismissConflict();

  if (decision === 'local') {
    saveSync.setSlotVersion(slotIndex, cloudVersion);
    saveSync.scheduleSave(hydrated);
  } else if (decision === 'conflict') {
    saveSync.raiseConflict({
      slotIndex,
      serverVersion: cloudVersion,
      updatedAt: cloudUpdatedAt,
      serverSave: cloudSave,
      localSave: hydrated,
      localBaseVersion: pending?.base ?? null,
    });
  } else {
    saveSync.setSlotVersion(slotIndex, cloudVersion);
    if (hydrated.daily.dateKey === cloudSave.daily.dateKey) {
      saveSync.markLoadedClean(hydrated);
    }
    clearPending?.(slotIndex);
  }

  return {
    decision,
    hydrated,
    cloudSave,
    serverName: hydrated.serverName || DEFAULT_SERVER_NAME,
  };
}

export interface ApplyConflictUseServerArgs {
  saveSync: SaveSyncManager;
  screen: string;
  pendingSlotIdx: 0 | 1 | 2;
  pendingIsNew: boolean;
  activeSave: SaveSlot | null;
}

export interface ApplyConflictUseServerResult {
  hydrated: SaveSlot;
  serverName: string;
  shouldUpdatePending: boolean;
  shouldUpdateActiveSave: boolean;
  shouldResetTransientWorldUi: boolean;
}

/**
 * 点击冲突条「加载最新进度」后的状态同步：
 * 同时刷新选服页挂起的 pendingLoadedSave / pendingServer 与世界内 activeSave，
 * 避免在选服页或预加载期间解决冲突后，进入世界时又把旧本地存档重新写回并覆写云端。
 */
export function applyConflictResolutionUseServer(
  args: ApplyConflictUseServerArgs,
): ApplyConflictUseServerResult | null {
  const { saveSync, screen, pendingSlotIdx, pendingIsNew, activeSave } = args;
  const serverSave = saveSync.resolveConflictUseServer();
  if (!serverSave) return null;

  const normalized = ensureV3State(serverSave);
  const hydrated = refreshDailyIfNeeded(normalized);
  if (hydrated.daily.dateKey === normalized.daily.dateKey) {
    saveSync.markLoadedClean(hydrated);
  }

  const shouldUpdatePending = !pendingIsNew && pendingSlotIdx === hydrated.slotIndex;
  const shouldUpdateActiveSave =
    screen === 'world' || (activeSave !== null && activeSave.slotIndex === hydrated.slotIndex);
  const shouldResetTransientWorldUi = screen === 'world';

  return {
    hydrated,
    serverName: hydrated.serverName || DEFAULT_SERVER_NAME,
    shouldUpdatePending,
    shouldUpdateActiveSave,
    shouldResetTransientWorldUi,
  };
}

export interface PrepareServerConfirmArgs {
  pendingLoadedSave: SaveSlot | null;
  fallbackStoreSlot: SaveSlot | null;
  serverName: string;
  hasConflict: boolean;
}

export interface PrepareServerConfirmResult {
  chosen: SaveSlot;
  updated: SaveSlot;
  changed: boolean;
  shouldPersistLocal: boolean;
  shouldFlushCloud: boolean;
}

function applyServerNameAndDaily(
  chosen: SaveSlot,
  serverName: string,
): { updated: SaveSlot; changed: boolean } {
  const serverChanged = chosen.serverName !== serverName;
  const candidate = serverChanged ? { ...chosen, serverName } : chosen;
  const refreshed = refreshDailyIfNeeded(candidate);
  const dailyChanged = refreshed.daily.dateKey !== candidate.daily.dateKey;
  if (!serverChanged && !dailyChanged) {
    return { updated: chosen, changed: false };
  }
  return { updated: refreshed, changed: true };
}

/**
 * 选服页点击「进入服务器」前的存档准备：
 * - 若未发生服务器名或跨日变化，保留原对象引用，避免破坏 lastAckedBySlot；
 * - 若仍有未解决冲突，不提前改写 pendingLoadedSave 或触发云端写入，交由进入世界前按实时状态收口。
 */
export function prepareServerConfirmSave(
  args: PrepareServerConfirmArgs,
): PrepareServerConfirmResult | null {
  const { pendingLoadedSave, fallbackStoreSlot, serverName, hasConflict } = args;
  const chosen = pendingLoadedSave ?? fallbackStoreSlot;
  if (!chosen) return null;

  const { updated, changed } = applyServerNameAndDaily(chosen, serverName);

  return {
    chosen,
    updated,
    changed,
    shouldPersistLocal: !hasConflict,
    shouldFlushCloud: changed && !hasConflict,
  };
}

export interface FinalizeServerConfirmArgs {
  sessionLocked: boolean;
  currentScreen: string;
  currentEpoch: number;
  expectedEpoch: number;
  pendingLoadedSave: SaveSlot | null;
  fallbackStoreSlot: SaveSlot | null;
  serverName: string;
  hasConflict: boolean;
}

export interface FinalizeServerConfirmResult {
  finalSave: SaveSlot;
  changed: boolean;
  shouldPersistLocal: boolean;
  shouldFlushCloud: boolean;
}

/**
 * 预加载结束进入世界前的最终收口（在 runRealPreload.onReady 内调用）：
 * 永远读取最新的 pendingLoadedSave，而不是预加载开始前闭包里捕获的旧存档；
 * 若等待期间会话已锁、已退回登录页或发起了新的选槽流程，则直接放弃进入。
 */
export function finalizeServerConfirmOnReady(
  args: FinalizeServerConfirmArgs,
): FinalizeServerConfirmResult | null {
  const {
    sessionLocked,
    currentScreen,
    currentEpoch,
    expectedEpoch,
    pendingLoadedSave,
    fallbackStoreSlot,
    serverName,
    hasConflict,
  } = args;

  if (sessionLocked || currentScreen !== 'server' || currentEpoch !== expectedEpoch) {
    return null;
  }

  const latestChosen = pendingLoadedSave ?? fallbackStoreSlot;
  if (!latestChosen) return null;

  const { updated: finalSave, changed } = applyServerNameAndDaily(latestChosen, serverName);

  return {
    finalSave,
    changed,
    shouldPersistLocal: changed && !hasConflict,
    shouldFlushCloud: changed && !hasConflict,
  };
}
