import type { SaveSlot } from '../data/types.ts';
import { decideSlotLoad, type PendingSyncInfo } from './pendingSync.ts';
import { ensureV3State, refreshDailyIfNeeded } from './save.ts';
import type { SaveSyncManager } from './saveSync.ts';

export const DEFAULT_SERVER_NAME = '0001 源深镇';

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
