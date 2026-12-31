import type {
  AuthoritativeOverrides,
  PutSaveResponse,
  SaveConflictResponse,
  SaveSlotSummary,
  SaveSlotsTuple,
} from '../../shared/protocol.ts';
import {
  applyAuthoritativeOverrides,
  bytesToHex,
  computeStateHashHex,
  encodeDelta,
  encodeDeltaAsync,
  encodeSnapshot,
  encodeSnapshotAsync,
  hexToBytes,
  randomWriteIdBytes,
  safeClone,
} from '../../shared/saveCodec/index.ts';
import type { SaveSlot } from '../data/types.ts';
import {
  SAVE_KEEPALIVE_HARD_CAP_BYTES,
  deleteSaveSlot,
  isApiError,
  isGatewayNonBusiness400,
  patchSaveDelta,
  postSaveSlot,
  postSaveSnapshot,
  putSaveSlot,
  putSaveSnapshot,
  utf8ByteLength,
  type ApiError,
} from './api.ts';
import { getBoundPageAccount, getPageAccountEpoch } from './pageAccount.ts';
import { ensureV3State } from './save.ts';
import type { PendingSyncStore } from './pendingSync.ts';

export type SyncStatus = 'idle' | 'synced' | 'syncing' | 'offline' | 'conflict';

export interface SaveConflictInfo {
  slotIndex: 0 | 1 | 2;
  serverVersion: number;
  updatedAt: string;
  serverSave: SaveSlot;
  localSave: SaveSlot;
  /** 本地冲突快照所基于的云端版本号（null 表示云端原本为空槽）；防止被误标为 serverVersion */
  localBaseVersion?: number | null;
  /** 服务端当前规范状态哈希（可选，供采用云端后免一次全量基线重建） */
  serverHash?: string;
}

export type SaveWriteTransportMode = 'patch' | 'put' | 'post';

export const SAVE_SYNC_ANOMALY_KIND = {
  KEEPALIVE_OVERSIZED: 3,
  TRANSPORT_FALLBACK: 4,
  WRITE_FAILED: 5,
} as const;

export const SAVE_SYNC_ANOMALY_THROTTLE_MS = 60_000;
export const SAVE_SYNC_ANOMALY_SESSION_CAP = 12;
export const SAVE_SYNC_FALLBACK_ANOMALY_SESSION_CAP = 6;

export interface SaveSyncPerfSample {
  slotIndex: 0 | 1 | 2;
  mode: 'delta' | 'snapshot' | 'json';
  status: number;
  bytes: number;
  rttMs: number;
  fallbackReason?: string;
  transport?: SaveWriteTransportMode;
}

export interface SaveSyncAnomalySample {
  slotIndex: 0 | 1 | 2;
  kind: number;
  httpStatus: number;
  payloadBytes: number;
  message: string;
  reason?: string;
  fromChannel?: string;
  toChannel?: string;
  errorCode?: string;
}

function isGatewaySaveMethodRejection(err: ApiError): boolean {
  return isGatewayNonBusiness400(err) || err.status === 405;
}

export interface SaveSyncSnapshot {
  status: SyncStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  conflict: SaveConflictInfo | null;
  retiredSlot?: 0 | 1 | 2;
  versions: Partial<Record<0 | 1 | 2, number>>;
}

export const SAVE_SYNC_DEBOUNCE_MS = 1200;
/** 玩得很快（每一两秒一个进度）时，两次自动上传之间至少隔这么久，每次带最新一份；关页面、关弹窗的补发不受限 */
export const SAVE_SYNC_MIN_INTERVAL_MS = 5000;
/** 上传失败（断网、服务器重启）后的重试间隔：从这里起翻倍，最长 SAVE_SYNC_RETRY_MAX_MS */
export const SAVE_SYNC_RETRY_BASE_MS = 2000;
export const SAVE_SYNC_RETRY_MAX_MS = 30_000;
/** 只有走路位置、游玩时长这类变化的存档最多攒这么久再上传；关页面、关弹窗时会立即补发 */
export const SAVE_SYNC_LAZY_MS = 60_000;
/** 活跃态增量达到 32 KiB 提前走普通 PATCH 刷盘，避免关页 keepalive 超过 48 KiB 上限 */
export const SAVE_SYNC_EARLY_FLUSH_DELTA_BYTES = 32 * 1024;
/** 关页 keepalive 硬帽 48 KiB（与 16 KiB 遥测 sendBeacon 之和严格 <= 64 KiB） */
export const SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES = SAVE_KEEPALIVE_HARD_CAP_BYTES;

const ZERO_HASH_8 = new Uint8Array(8);
const ZERO_WRITE_ID_16 = new Uint8Array(16);

class StaleSyncSessionError extends Error {
  constructor() {
    super('SYNC_SESSION_STALE');
    this.name = 'StaleSyncSessionError';
  }
}

interface WriteSessionBinding {
  syncEpoch: number;
  resetEpoch: number;
  accountId: number | null;
  pageAccountEpoch: number;
}

interface AckedBinaryBaseline {
  save: SaveSlot;
  stateHashHex: string;
  version: number;
}

interface SentSavePayloadResult {
  res: PutSaveResponse;
  sentSnapshot: SaveSlot;
  sentStateHashHex?: string;
}

/**
 * 深拷贝存档快照用于 `saveSync` 基线与在途载荷隔离，防止任何外部原地修改
 * （或浅拷贝后对嵌套数组/对象的写入）反向污染基线并导致 `PATCH_VERIFY_FAILED` (422)。
 */
export function cloneSaveSnapshot(save: SaveSlot): SaveSlot {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(save);
    } catch {
      // Fallback for environments or legacy callers carrying non-cloneable helper fields
    }
  }
  return safeClone(save);
}

export class SaveSyncManager {
  private status: SyncStatus = 'idle';
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private conflict: SaveConflictInfo | null = null;
  private retiredSlot?: 0 | 1 | 2;
  private readonly versions = new Map<0 | 1 | 2, number>();
  private debounceTimer: number | null = null;
  private dirtySlot: SaveSlot | null = null;
  private queuedSlot: SaveSlot | null = null;
  private inFlight: Promise<boolean> | null = null;
  private inFlightRequestActive = false;
  private inFlightKeepalive = false;
  private inFlightTarget: SaveSlot | null = null;
  private inFlightSnapshot: SaveSlot | null = null;
  private inFlightExpectedVersion: number | undefined = undefined;
  private inFlightBackupDispatched = false;
  private queuedRetryTarget: SaveSlot | null = null;
  private needsImmediateFollowUp = false;
  private pendingExternalCreditCount = 0;
  private externalCreditTail: Promise<void> = Promise.resolve();
  private readonly expectedExternalCredits = new Map<symbol, { slotIndex: 0 | 1 | 2; version: number }>();
  /** 每个槽位服务器最后确认收下的那份存档；判断「还有没有没上传的进度」以它为准，不只看脏标记 */
  private readonly lastAckedBySlot = new Map<0 | 1 | 2, SaveSlot>();
  /** 快照产生时所在的槽位载入代次和云端版本：槽位重新载入后，旧快照仍按它原来的版本上传（冲突交给玩家） */
  private readonly snapshotBase = new WeakMap<SaveSlot, { gen: number; version: number | undefined }>();
  /** 槽位每次从服务器重新载入就加一；载入之前发出的请求回来时不再改这个槽的版本号 */
  private readonly slotGen = new Map<0 | 1 | 2, number>();
  /** 每份存档快照第一次交给管理器时编号；编号大的包含编号小的全部进度（都是整份存档） */
  private readonly snapshotSeq = new WeakMap<SaveSlot, number>();
  private snapshotCounter = 0;
  private resetEpoch = 0;
  private syncEpoch = 0;
  private boundAccountId: number | null = null;
  private rejectedSave: SaveSlot | null = null;
  private retryAttempt = 0;
  private timerDueAt = 0;
  private lastPutStartedAt = Number.NEGATIVE_INFINITY;
  /** 仅记录本标签页实际发出的写入 (clientWriteId -> { slotIndex, targetHashHex })，严禁仅凭 updatedAt 自动认领 409 */
  private readonly recentTabWrites = new Map<string, { slotIndex: 0 | 1 | 2; targetHashHex: string }>();
  private enabled = false;
  private frozen = false;
  private frozenReason: string | null = null;
  private readonly listeners = new Set<(snap: SaveSyncSnapshot) => void>();
  private onUnauthorized?: () => void;
  private onAuthoritativeUpdate?: (slotIndex: 0 | 1 | 2, overrides: AuthoritativeOverrides) => void;
  private onSyncPerf?: (sample: SaveSyncPerfSample) => void;
  private onSyncAnomaly?: (sample: SaveSyncAnomalySample) => void;
  private pendingStore: PendingSyncStore | null = null;
  /** null = 按服务端 X-State-Hash 自动协商；true = 强制启用；false = 服务端不支持(415/旧端)降级 JSON */
  private binaryProtocolSupported: boolean | null = null;
  /** 会话级传输降级记忆（纯内存，不落 localStorage）：一旦确认网关拒收 PATCH/PUT 并通过后续通道落盘即切直通 */
  private writeTransportMode: SaveWriteTransportMode = 'patch';
  private readonly anomalyThrottleUntil = new Map<string, number>();
  private anomalyFallbackSessionCount = 0;
  private anomalyFailureSessionCount = 0;
  private pageUnloading = false;
  private lastWriteAttemptMeta: { channel: string; payloadBytes: number } | null = null;
  private readonly binaryEligibleSlots = new Set<0 | 1 | 2>();
  private readonly baselines = new Map<0 | 1 | 2, AckedBinaryBaseline>();
  private readonly writeIdBySave = new WeakMap<SaveSlot, Uint8Array>();

  getWriteTransportMode(): SaveWriteTransportMode {
    return this.writeTransportMode;
  }

  private bumpSyncEpoch(): void {
    this.syncEpoch += 1;
    this.queuedRetryTarget = null;
  }

  setAccountId(id: number | null): void {
    if (id !== this.boundAccountId) {
      this.bumpSyncEpoch();
      this.boundAccountId = id;
    }
  }

  destroy(): void {
    this.bumpSyncEpoch();
    this.resetEpoch += 1;
    this.boundAccountId = null;
    this.clearTimers();
    this.enabled = false;
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.conflict = null;
    this.baselines.clear();
    this.binaryEligibleSlots.clear();
    this.writeTransportMode = 'patch';
    this.anomalyThrottleUntil.clear();
    this.anomalyFallbackSessionCount = 0;
    this.anomalyFailureSessionCount = 0;
    this.pageUnloading = false;
    this.lastWriteAttemptMeta = null;
    this.recentTabWrites.clear();
    this.inFlight = null;
    this.inFlightRequestActive = false;
    this.inFlightKeepalive = false;
    this.inFlightTarget = null;
    this.inFlightSnapshot = null;
    this.inFlightExpectedVersion = undefined;
    this.inFlightBackupDispatched = false;
    this.queuedRetryTarget = null;
    this.needsImmediateFollowUp = false;
    this.expectedExternalCredits.clear();
  }

  private captureWriteBinding(): WriteSessionBinding {
    const pageAccount = getBoundPageAccount();
    const accountId = this.boundAccountId !== null ? this.boundAccountId : pageAccount;
    return {
      syncEpoch: this.syncEpoch,
      resetEpoch: this.resetEpoch,
      accountId,
      pageAccountEpoch: getPageAccountEpoch(),
    };
  }

  private isWriteBindingValid(binding: WriteSessionBinding): boolean {
    if (this.frozen) return false;
    if (this.syncEpoch !== binding.syncEpoch || this.resetEpoch !== binding.resetEpoch) return false;
    if (getPageAccountEpoch() !== binding.pageAccountEpoch) return false;
    if (this.boundAccountId !== null && this.boundAccountId !== binding.accountId) return false;
    const currentPageAccount = getBoundPageAccount();
    if (currentPageAccount !== null && binding.accountId !== null && currentPageAccount !== binding.accountId) {
      return false;
    }
    return true;
  }

  private assertWriteBindingValid(binding: WriteSessionBinding): void {
    if (!this.isWriteBindingValid(binding)) {
      throw new StaleSyncSessionError();
    }
  }

  private recordTabWrite(writeIdHex: string, slotIndex: 0 | 1 | 2, targetHashHex: string): void {
    const normalizedId = writeIdHex.toLowerCase();
    const normalizedHash = targetHashHex.toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(normalizedId) || !/^[0-9a-f]{16}$/.test(normalizedHash)) return;
    if (this.recentTabWrites.has(normalizedId)) {
      this.recentTabWrites.delete(normalizedId);
    }
    this.recentTabWrites.set(normalizedId, { slotIndex, targetHashHex: normalizedHash });
    if (this.recentTabWrites.size > 24) {
      const oldest = this.recentTabWrites.keys().next().value;
      if (oldest !== undefined) this.recentTabWrites.delete(oldest);
    }
  }

  private clearTabWritesForSlot(slotIndex: 0 | 1 | 2): void {
    for (const [id, entry] of this.recentTabWrites) {
      if (entry.slotIndex === slotIndex) {
        this.recentTabWrites.delete(id);
      }
    }
  }

  private isSelfAuthoredConflict(
    slotIndex: 0 | 1 | 2,
    expectedVersion: number | undefined,
    conflict: SaveConflictResponse,
  ): boolean {
    // 严禁对 BASE_HASH_MISMATCH / IDEMPOTENCY_CONFLICT / 建角(expectedVersion 0) 做自动覆盖
    if (conflict.error !== 'VERSION_CONFLICT') return false;
    if (expectedVersion === 0) return false;
    const serverWriteId =
      typeof conflict.serverWriteId === 'string' ? conflict.serverWriteId.toLowerCase() : '';
    const serverWriteHash =
      typeof conflict.serverWriteHash === 'string' && conflict.serverWriteHash
        ? conflict.serverWriteHash.toLowerCase()
        : typeof conflict.serverHash === 'string'
          ? conflict.serverHash.toLowerCase()
          : '';
    if (!serverWriteId || !serverWriteHash) return false;
    const recorded = this.recentTabWrites.get(serverWriteId);
    if (!recorded) return false;
    return recorded.slotIndex === slotIndex && recorded.targetHashHex === serverWriteHash;
  }

  private preserveSnapshotMeta(oldSlot: SaveSlot, newSlot: SaveSlot): void {
    if (oldSlot === newSlot) return;
    const seq = this.snapshotSeq.get(oldSlot);
    if (seq !== undefined) this.snapshotSeq.set(newSlot, seq);
    const base = this.snapshotBase.get(oldSlot);
    if (base !== undefined) this.snapshotBase.set(newSlot, base);
  }

  setUnauthorizedHandler(handler?: () => void): void {
    this.onUnauthorized = handler;
  }

  setAuthoritativeUpdateHandler(
    handler?: (slotIndex: 0 | 1 | 2, overrides: AuthoritativeOverrides) => void,
  ): void {
    this.onAuthoritativeUpdate = handler;
  }

  setSyncTelemetryHandlers(handlers?: {
    onPerf?: (sample: SaveSyncPerfSample) => void;
    onAnomaly?: (sample: SaveSyncAnomalySample) => void;
  }): void {
    this.onSyncPerf = handlers?.onPerf;
    this.onSyncAnomaly = handlers?.onAnomaly;
  }

  setBinaryProtocolEnabled(enabled: boolean): void {
    this.binaryProtocolSupported = enabled;
    if (!enabled) {
      this.baselines.clear();
      this.binaryEligibleSlots.clear();
    }
  }

  private tryComputeStateHashHex(save: SaveSlot): string | null {
    try {
      return computeStateHashHex(save);
    } catch {
      return null;
    }
  }

  /**
   * 写入隔离后的私有基线快照。入参 `isolatedSnapshot` 必须是完全独立于外部活状态的深拷贝。
   */
  private storeBaselineSnapshot(
    slotIndex: 0 | 1 | 2,
    isolatedSnapshot: SaveSlot,
    version: number,
    expectedHashHex?: string,
    precomputedHashHex?: string,
  ): void {
    const computed = precomputedHashHex ?? this.tryComputeStateHashHex(isolatedSnapshot);
    if (!computed) {
      this.baselines.delete(slotIndex);
      return;
    }
    if (expectedHashHex !== undefined && computed !== expectedHashHex) {
      this.baselines.delete(slotIndex);
      return;
    }
    this.baselines.set(slotIndex, {
      save: isolatedSnapshot,
      stateHashHex: expectedHashHex ?? computed,
      version,
    });
  }

  private getWriteIdFor(save: SaveSlot): Uint8Array {
    let id = this.writeIdBySave.get(save);
    if (!id) {
      id = randomWriteIdBytes();
      this.writeIdBySave.set(save, id);
    }
    return id;
  }

  private isBinaryActiveFor(slotIndex: 0 | 1 | 2): boolean {
    if (this.binaryProtocolSupported === false) return false;
    return this.binaryProtocolSupported === true || this.binaryEligibleSlots.has(slotIndex);
  }

  private reportSyncPerf(sample: SaveSyncPerfSample): void {
    try {
      this.onSyncPerf?.(sample);
    } catch {
      // Never break save flow due to telemetry hook
    }
  }

  private reportSyncAnomaly(sample: SaveSyncAnomalySample): void {
    try {
      this.onSyncAnomaly?.(sample);
    } catch {
      // Never break save flow due to telemetry hook
    }
  }

  private reportThrottledSyncAnomaly(
    dedupeKey: string,
    sample: SaveSyncAnomalySample,
    capKind: 'fallback' | 'failure',
  ): void {
    const nowMs = Date.now();
    const until = this.anomalyThrottleUntil.get(dedupeKey) ?? 0;
    if (nowMs < until) return;
    if (
      capKind === 'failure' &&
      this.anomalyFailureSessionCount >= SAVE_SYNC_ANOMALY_SESSION_CAP
    ) {
      return;
    }
    if (
      capKind === 'fallback' &&
      this.anomalyFallbackSessionCount >= SAVE_SYNC_FALLBACK_ANOMALY_SESSION_CAP
    ) {
      return;
    }
    this.anomalyThrottleUntil.set(dedupeKey, nowMs + SAVE_SYNC_ANOMALY_THROTTLE_MS);
    if (this.anomalyThrottleUntil.size > 64) {
      for (const [k, exp] of this.anomalyThrottleUntil) {
        if (exp <= nowMs) this.anomalyThrottleUntil.delete(k);
      }
    }
    if (capKind === 'failure') {
      this.anomalyFailureSessionCount += 1;
    } else {
      this.anomalyFallbackSessionCount += 1;
    }
    this.reportSyncAnomaly(sample);
  }

  private reportTransportFallbackAnomaly(
    slotIndex: 0 | 1 | 2,
    fromChannel: string,
    toChannel: string,
    err: ApiError,
    payloadBytes: number,
    reason: string,
  ): void {
    this.reportThrottledSyncAnomaly(
      `downgrade:${fromChannel}->${toChannel}:${err.status}`,
      {
        slotIndex,
        kind: SAVE_SYNC_ANOMALY_KIND.TRANSPORT_FALLBACK,
        httpStatus: err.status,
        payloadBytes,
        reason,
        fromChannel,
        toChannel,
        errorCode: String(err.code),
        message: `Save transport fallback ${fromChannel}->${toChannel} (HTTP ${err.status}, reason=${reason})`,
      },
      'fallback',
    );
  }

  private reportTerminalWriteFailure(
    slotIndex: 0 | 1 | 2,
    err: unknown,
    opts?: { keepalive?: boolean },
  ): void {
    const httpStatus = isApiError(err) ? err.status : 0;
    const isUnloadingAbort =
      httpStatus === 0 &&
      (Boolean(opts?.keepalive) ||
        this.pageUnloading ||
        (typeof document !== 'undefined' && document.visibilityState === 'hidden'));
    if (isUnloadingAbort) return;
    const errorCode = isApiError(err) ? String(err.code) : 'UNEXPECTED_ERROR';
    const channel = this.lastWriteAttemptMeta?.channel ?? this.writeTransportMode;
    const payloadBytes = this.lastWriteAttemptMeta?.payloadBytes ?? 0;
    this.reportThrottledSyncAnomaly(
      `fail:${slotIndex}:${httpStatus}:${errorCode}`,
      {
        slotIndex,
        kind: SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED,
        httpStatus,
        payloadBytes,
        reason: 'write_failed',
        fromChannel: channel,
        errorCode,
        message: `Save write failed via ${channel} (HTTP ${httpStatus}, code=${errorCode})`,
      },
      'failure',
    );
  }

  /**
   * 登记刚从服务端加载的云端基线与权威 `stateHash`，使后续写档直接进入 `SNJD` 增量通道。
   * 若 `stateHashHex` 与本地规范哈希不完全一致（例如历史未规范老档），仅开启二进制通道而不伪造基线，
   * 下次保存自动发一次 `SNJW` 全量快照对齐后再切回增量。
   */
  markCloudLoaded(slot: SaveSlot, version: number, stateHashHex?: string): void {
    if (this.frozen) return;
    if (stateHashHex && /^[0-9a-f]{16}$/i.test(stateHashHex)) {
      const normalizedHash = stateHashHex.toLowerCase();
      this.binaryEligibleSlots.add(slot.slotIndex);
      const snapshot = cloneSaveSnapshot(slot);
      this.storeBaselineSnapshot(slot.slotIndex, snapshot, version, normalizedHash);
    } else if (this.binaryProtocolSupported === true) {
      const snapshot = cloneSaveSnapshot(slot);
      this.storeBaselineSnapshot(slot.slotIndex, snapshot, version);
    }
  }

  private commitBaselineAfterAck(
    target: SaveSlot,
    res: PutSaveResponse,
    sentSnapshot?: SaveSlot,
    sentStateHashHex?: string,
  ): void {
    let baselineSave = sentSnapshot ?? cloneSaveSnapshot(target);
    let precomputedHashHex = sentSnapshot ? sentStateHashHex : undefined;
    if (res.serverOwnedRestored && res.authoritativeOverrides) {
      baselineSave = applyAuthoritativeOverrides(baselineSave, res.authoritativeOverrides);
      precomputedHashHex = undefined;
      if (this.dirtySlot && this.dirtySlot.slotIndex === target.slotIndex && this.dirtySlot !== target) {
        const updatedDirty = applyAuthoritativeOverrides(this.dirtySlot, res.authoritativeOverrides);
        if (updatedDirty !== this.dirtySlot) {
          this.preserveSnapshotMeta(this.dirtySlot, updatedDirty);
          this.dirtySlot = updatedDirty;
        }
      }
      try {
        this.onAuthoritativeUpdate?.(target.slotIndex, res.authoritativeOverrides);
      } catch {
        // Isolate UI callback errors from sync state machine
      }
    }

    const serverHash = typeof res.stateHash === 'string' && /^[0-9a-f]{16}$/i.test(res.stateHash)
      ? res.stateHash.toLowerCase()
      : null;
    if (!serverHash) {
      this.baselines.delete(target.slotIndex);
      return;
    }

    this.binaryEligibleSlots.add(target.slotIndex);
    // Server sanitized/normalized an edge field when hash mismatches: clear baseline so next save
    // sends one SNJW snapshot rather than ever risking a 409 BASE_HASH_MISMATCH loop.
    this.storeBaselineSnapshot(
      target.slotIndex,
      baselineSave,
      res.version,
      serverHash,
      precomputedHashHex,
    );
  }

  private clearInFlight(): void {
    this.inFlight = null;
    this.inFlightRequestActive = false;
    this.inFlightKeepalive = false;
    this.inFlightTarget = null;
    this.inFlightSnapshot = null;
    this.inFlightExpectedVersion = undefined;
    this.inFlightBackupDispatched = false;
  }

  private async sendJsonWriteWithCap(
    target: SaveSlot,
    expectedVersion: number | undefined,
    opts: { keepalive: boolean; onTransportKeepalive?: (actualKeepalive: boolean) => void },
    binding: WriteSessionBinding,
    elapsed: () => number,
    transport: 'put' | 'post',
    fallbackReason?: string,
  ): Promise<PutSaveResponse> {
    this.assertWriteBindingValid(binding);
    const payloadBytes = utf8ByteLength(JSON.stringify({ save: target, expectedVersion }));
    const allowKeepalive =
      opts.keepalive && payloadBytes <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES;
    opts.onTransportKeepalive?.(allowKeepalive);
    if (opts.keepalive && !allowKeepalive) {
      this.reportSyncAnomaly({
        slotIndex: target.slotIndex,
        kind: SAVE_SYNC_ANOMALY_KIND.KEEPALIVE_OVERSIZED,
        httpStatus: 0,
        payloadBytes,
        message: `Keepalive JSON exceeded 48KiB (${payloadBytes}B)`,
      });
    }
    this.lastWriteAttemptMeta = { channel: transport, payloadBytes };
    const reqOpts = {
      keepalive: allowKeepalive,
      maxKeepaliveBytes: SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES,
      accountId: binding.accountId,
      accountEpoch: binding.pageAccountEpoch,
    };
    const res =
      transport === 'post'
        ? await postSaveSlot(target.slotIndex, { save: target, expectedVersion }, reqOpts)
        : await putSaveSlot(target.slotIndex, { save: target, expectedVersion }, reqOpts);
    this.assertWriteBindingValid(binding);
    this.reportSyncPerf({
      slotIndex: target.slotIndex,
      mode: 'json',
      status: 200,
      bytes: payloadBytes,
      rttMs: elapsed(),
      transport,
      ...(fallbackReason ? { fallbackReason } : {}),
    });
    return res;
  }

  private async sendSavePayload(
    target: SaveSlot,
    expectedVersion: number | undefined,
    opts: { keepalive: boolean; onTransportKeepalive?: (actualKeepalive: boolean) => void },
    binding: WriteSessionBinding,
  ): Promise<SentSavePayloadResult> {
    this.assertWriteBindingValid(binding);
    const startedMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = () =>
      Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedMs));

    // 发送前立即冻结一份私有深拷贝，既避免异步在途期间外部原地修改污染发包/基线，
    // 又能在 200 ACK 后零额外拷贝直接作为下一代基线保存。
    const sentSnapshot = cloneSaveSnapshot(target);
    if (this.inFlightTarget === target) {
      this.inFlightSnapshot = sentSnapshot;
    }

    let fallbackReason: string | undefined;
    let patchGatewayRejected = false;
    let usePostFallback = this.writeTransportMode === 'post';

    if (!this.isBinaryActiveFor(sentSnapshot.slotIndex)) {
      if (!usePostFallback) {
        try {
          const res = await this.sendJsonWriteWithCap(
            sentSnapshot,
            expectedVersion,
            opts,
            binding,
            elapsed,
            'put',
          );
          return { res, sentSnapshot };
        } catch (err) {
          if (err instanceof StaleSyncSessionError) throw err;
          this.assertWriteBindingValid(binding);
          if (isApiError(err) && isGatewaySaveMethodRejection(err)) {
            const payloadBytes = this.lastWriteAttemptMeta?.payloadBytes ?? 0;
            const postReason = `put_gateway_${err.status}_post_fallback`;
            fallbackReason = postReason;
            this.reportTransportFallbackAnomaly(
              sentSnapshot.slotIndex,
              'put',
              'post',
              err,
              payloadBytes,
              postReason,
            );
          } else {
            throw err;
          }
        }
      }
      const res = await this.sendJsonWriteWithCap(
        sentSnapshot,
        expectedVersion,
        opts,
        binding,
        elapsed,
        'post',
        fallbackReason,
      );
      this.writeTransportMode = 'post';
      return { res, sentSnapshot };
    }

    const writeId = this.getWriteIdFor(target);
    const writeIdHex = bytesToHex(writeId);
    const base = this.baselines.get(sentSnapshot.slotIndex);
    const canDelta =
      this.writeTransportMode === 'patch' &&
      base !== undefined &&
      expectedVersion !== undefined &&
      expectedVersion > 0 &&
      base.version === expectedVersion &&
      base.save.quwanId === sentSnapshot.quwanId &&
      base.save.createdAt === sentSnapshot.createdAt;

    // 1. Delta-first (`PATCH /api/save/:slot` with `SNJD` v2) — zero overhead on healthy browsers
    if (canDelta && expectedVersion !== undefined) {
      let deltaEncoded: ReturnType<typeof encodeDelta> | null;
      try {
        const baseHashBytes = hexToBytes(base.stateHashHex, 8);
        deltaEncoded = opts.keepalive
          ? encodeDelta(base.save, sentSnapshot, {
              expectedVersion,
              clientWriteId: writeId,
              baseHashBytes,
              compress: false,
            })
          : await encodeDeltaAsync(base.save, sentSnapshot, {
              expectedVersion,
              clientWriteId: writeId,
              baseHashBytes,
            });
      } catch {
        deltaEncoded = null;
        fallbackReason = 'delta_encode_error';
      }

      if (deltaEncoded) {
        this.assertWriteBindingValid(binding);
        const allowKeepalive =
          opts.keepalive && deltaEncoded.frame.byteLength <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES;
        opts.onTransportKeepalive?.(allowKeepalive);
        if (opts.keepalive && !allowKeepalive) {
          this.reportSyncAnomaly({
            slotIndex: sentSnapshot.slotIndex,
            kind: SAVE_SYNC_ANOMALY_KIND.KEEPALIVE_OVERSIZED,
            httpStatus: 0,
            payloadBytes: deltaEncoded.frame.byteLength,
            message: `Keepalive delta exceeded 48KiB (${deltaEncoded.frame.byteLength}B)`,
          });
        }
        this.recordTabWrite(writeIdHex, sentSnapshot.slotIndex, deltaEncoded.targetHashHex);
        this.lastWriteAttemptMeta = { channel: 'patch', payloadBytes: deltaEncoded.frame.byteLength };
        try {
          const res = await patchSaveDelta(sentSnapshot.slotIndex, deltaEncoded.frame, {
            keepalive: allowKeepalive,
            accountId: binding.accountId,
            accountEpoch: binding.pageAccountEpoch,
          });
          this.assertWriteBindingValid(binding);
          this.reportSyncPerf({
            slotIndex: sentSnapshot.slotIndex,
            mode: 'delta',
            status: 200,
            bytes: deltaEncoded.frame.byteLength,
            rttMs: elapsed(),
            transport: 'patch',
          });
          return { res, sentSnapshot, sentStateHashHex: deltaEncoded.targetHashHex };
        } catch (err) {
          if (err instanceof StaleSyncSessionError) throw err;
          // 切号/登出/冻结后绝不继续 422/415/404/400 回退，也不污染新会话协议或基线状态
          this.assertWriteBindingValid(binding);
          if (isApiError(err)) {
            if (err.status === 422) {
              // Server could not verify delta targetHash / uid -> clear baseline and auto-fallback to SNJW snapshot
              this.baselines.delete(sentSnapshot.slotIndex);
              fallbackReason = 'delta_422_fallback';
            } else if (isGatewayNonBusiness400(err)) {
              // Gateway/proxy intercepted PATCH with non-business 400 (e.g. iOS Quark nginx 166B HTML):
              // downgrade in-place to full snapshot PUT (and escalate to POST if PUT is also blocked).
              patchGatewayRejected = true;
              fallbackReason = 'patch_gateway_400_fallback';
              this.reportTransportFallbackAnomaly(
                sentSnapshot.slotIndex,
                'patch',
                'put',
                err,
                deltaEncoded.frame.byteLength,
                fallbackReason,
              );
            } else if (
              err.status === 415 ||
              err.status === 405 ||
              (err.status === 404 && String(err.code) === 'NOT_FOUND')
            ) {
              // Legacy server without binary PATCH (415/405 or 404 NOT_FOUND, distinct from 404 SLOT_EMPTY)
              this.binaryProtocolSupported = false;
              this.baselines.clear();
              this.binaryEligibleSlots.clear();
              const legacyReason = `delta_${err.status}_json_downgrade`;
              try {
                const res = await this.sendJsonWriteWithCap(
                  sentSnapshot,
                  expectedVersion,
                  opts,
                  binding,
                  elapsed,
                  'put',
                  legacyReason,
                );
                return { res, sentSnapshot };
              } catch (putErr) {
                if (putErr instanceof StaleSyncSessionError) throw putErr;
                this.assertWriteBindingValid(binding);
                if (isApiError(putErr) && isGatewaySaveMethodRejection(putErr)) {
                  const payloadBytes = this.lastWriteAttemptMeta?.payloadBytes ?? 0;
                  const postReason = `delta_${err.status}_put_${putErr.status}_post_fallback`;
                  this.reportTransportFallbackAnomaly(
                    sentSnapshot.slotIndex,
                    'put',
                    'post',
                    putErr,
                    payloadBytes,
                    postReason,
                  );
                  const res = await this.sendJsonWriteWithCap(
                    sentSnapshot,
                    expectedVersion,
                    opts,
                    binding,
                    elapsed,
                    'post',
                    postReason,
                  );
                  this.writeTransportMode = 'post';
                  return { res, sentSnapshot };
                }
                throw putErr;
              }
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      }
    }

    // 2. Full binary `SNJW` v2 snapshot (`PUT /api/save/:slot`, escalating to `POST /api/save/:slot/sync`)
    this.assertWriteBindingValid(binding);
    let snapEncoded: ReturnType<typeof encodeSnapshot> | null;
    try {
      snapEncoded = opts.keepalive
        ? encodeSnapshot(sentSnapshot, { compress: false })
        : await encodeSnapshotAsync(sentSnapshot);
    } catch {
      snapEncoded = null;
    }

    let binaryPostGatewayRejected = false;
    let tryJsonFallback = !snapEncoded;

    if (snapEncoded && !usePostFallback) {
      this.assertWriteBindingValid(binding);
      const allowKeepalive =
        opts.keepalive && snapEncoded.frame.byteLength <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES;
      opts.onTransportKeepalive?.(allowKeepalive);
      if (opts.keepalive && !allowKeepalive) {
        this.reportSyncAnomaly({
          slotIndex: sentSnapshot.slotIndex,
          kind: SAVE_SYNC_ANOMALY_KIND.KEEPALIVE_OVERSIZED,
          httpStatus: 0,
          payloadBytes: snapEncoded.frame.byteLength,
          message: `Keepalive snapshot exceeded 48KiB (${snapEncoded.frame.byteLength}B)`,
        });
      }
      this.recordTabWrite(writeIdHex, sentSnapshot.slotIndex, snapEncoded.stateHashHex);
      this.lastWriteAttemptMeta = { channel: 'put', payloadBytes: snapEncoded.frame.byteLength };
      try {
        const res = await putSaveSnapshot(
          sentSnapshot.slotIndex,
          snapEncoded.frame,
          {
            expectedVersion,
            clientWriteId: writeIdHex,
            stateHash: snapEncoded.stateHashHex,
          },
          {
            keepalive: allowKeepalive,
            accountId: binding.accountId,
            accountEpoch: binding.pageAccountEpoch,
          },
        );
        this.assertWriteBindingValid(binding);
        if (patchGatewayRejected && this.writeTransportMode === 'patch') {
          this.writeTransportMode = 'put';
        }
        this.reportSyncPerf({
          slotIndex: sentSnapshot.slotIndex,
          mode: 'snapshot',
          status: 200,
          bytes: snapEncoded.frame.byteLength,
          rttMs: elapsed(),
          transport: 'put',
          ...(fallbackReason ? { fallbackReason } : {}),
        });
        return { res, sentSnapshot, sentStateHashHex: snapEncoded.stateHashHex };
      } catch (err) {
        if (err instanceof StaleSyncSessionError) throw err;
        this.assertWriteBindingValid(binding);
        if (isApiError(err) && isGatewaySaveMethodRejection(err)) {
          const postReason = patchGatewayRejected
            ? `patch_put_gateway_${err.status}_post_fallback`
            : `put_gateway_${err.status}_post_fallback`;
          fallbackReason = postReason;
          this.reportTransportFallbackAnomaly(
            sentSnapshot.slotIndex,
            'put',
            'post',
            err,
            snapEncoded.frame.byteLength,
            postReason,
          );
          usePostFallback = true;
        } else if (
          isApiError(err) &&
          (err.status === 415 || (err.status === 400 && String(err.code) === 'INVALID_JSON'))
        ) {
          this.binaryProtocolSupported = false;
          this.baselines.clear();
          this.binaryEligibleSlots.clear();
          fallbackReason = `snapshot_${err.status}_json_downgrade`;
          tryJsonFallback = true;
        } else {
          throw err;
        }
      }
    }

    if (snapEncoded && usePostFallback && !tryJsonFallback) {
      this.assertWriteBindingValid(binding);
      const allowKeepalive =
        opts.keepalive && snapEncoded.frame.byteLength <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES;
      opts.onTransportKeepalive?.(allowKeepalive);
      if (opts.keepalive && !allowKeepalive) {
        this.reportSyncAnomaly({
          slotIndex: sentSnapshot.slotIndex,
          kind: SAVE_SYNC_ANOMALY_KIND.KEEPALIVE_OVERSIZED,
          httpStatus: 0,
          payloadBytes: snapEncoded.frame.byteLength,
          message: `Keepalive snapshot exceeded 48KiB (${snapEncoded.frame.byteLength}B)`,
        });
      }
      this.recordTabWrite(writeIdHex, sentSnapshot.slotIndex, snapEncoded.stateHashHex);
      this.lastWriteAttemptMeta = { channel: 'post', payloadBytes: snapEncoded.frame.byteLength };
      try {
        const res = await postSaveSnapshot(
          sentSnapshot.slotIndex,
          snapEncoded.frame,
          {
            expectedVersion,
            clientWriteId: writeIdHex,
            stateHash: snapEncoded.stateHashHex,
          },
          {
            keepalive: allowKeepalive,
            accountId: binding.accountId,
            accountEpoch: binding.pageAccountEpoch,
          },
        );
        this.assertWriteBindingValid(binding);
        this.writeTransportMode = 'post';
        this.reportSyncPerf({
          slotIndex: sentSnapshot.slotIndex,
          mode: 'snapshot',
          status: 200,
          bytes: snapEncoded.frame.byteLength,
          rttMs: elapsed(),
          transport: 'post',
          ...(fallbackReason ? { fallbackReason } : {}),
        });
        return { res, sentSnapshot, sentStateHashHex: snapEncoded.stateHashHex };
      } catch (err) {
        if (err instanceof StaleSyncSessionError) throw err;
        this.assertWriteBindingValid(binding);
        if (isApiError(err) && isGatewayNonBusiness400(err)) {
          binaryPostGatewayRejected = true;
          const jsonPostReason = 'post_bin_gateway_400_json_fallback';
          fallbackReason = jsonPostReason;
          this.reportTransportFallbackAnomaly(
            sentSnapshot.slotIndex,
            'post_bin',
            'post_json',
            err,
            snapEncoded.frame.byteLength,
            jsonPostReason,
          );
        } else if (
          isApiError(err) &&
          (err.status === 415 || (err.status === 400 && String(err.code) === 'INVALID_JSON'))
        ) {
          this.binaryProtocolSupported = false;
          this.baselines.clear();
          this.binaryEligibleSlots.clear();
          fallbackReason = `post_snapshot_${err.status}_json_downgrade`;
        } else {
          throw err;
        }
      }
    }

    // 3. Final fallback: legacy JSON PUT (or JSON POST if gateway rejected PUT/binary POST)
    if (!usePostFallback) {
      try {
        const res = await this.sendJsonWriteWithCap(
          sentSnapshot,
          expectedVersion,
          opts,
          binding,
          elapsed,
          'put',
          fallbackReason,
        );
        if (patchGatewayRejected && this.writeTransportMode === 'patch') {
          this.writeTransportMode = 'put';
        }
        return { res, sentSnapshot };
      } catch (err) {
        if (err instanceof StaleSyncSessionError) throw err;
        this.assertWriteBindingValid(binding);
        if (isApiError(err) && isGatewaySaveMethodRejection(err)) {
          const payloadBytes = this.lastWriteAttemptMeta?.payloadBytes ?? 0;
          const postReason = `json_put_gateway_${err.status}_post_fallback`;
          fallbackReason = postReason;
          this.reportTransportFallbackAnomaly(
            sentSnapshot.slotIndex,
            'put',
            'post',
            err,
            payloadBytes,
            postReason,
          );
        } else {
          throw err;
        }
      }
    }

    const res = await this.sendJsonWriteWithCap(
      sentSnapshot,
      expectedVersion,
      opts,
      binding,
      elapsed,
      'post',
      fallbackReason,
    );
    this.writeTransportMode = 'post';
    if (binaryPostGatewayRejected) {
      this.binaryProtocolSupported = false;
      this.baselines.clear();
      this.binaryEligibleSlots.clear();
    }
    return { res, sentSnapshot };
  }

  /** 按账号持久化「哪个槽位有没传上去的进度、基于哪个云版本」，刷新后选角时对账用 */
  setPendingStore(store: PendingSyncStore | null): void {
    this.pendingStore = store;
    if (this.dirtySlot) this.syncPendingStore(this.dirtySlot.slotIndex);
  }

  private syncPendingStore(slotIndex: 0 | 1 | 2): void {
    if (!this.pendingStore) return;
    const pending = this.dirtySlot;
    const activeConflict = this.conflict?.slotIndex === slotIndex ? this.conflict : null;
    if (pending && pending.slotIndex === slotIndex && !this.isAcked(pending)) {
      const base = this.expectedVersionFor(pending) ?? null;
      // 冲突未解决前绝不能把 pendingSync 的基准版本覆盖成 >= serverVersion，
      // 否则刷新后 decideSlotLoad 会误判为云端未变，用旧本地存档直接覆写云端
      if (activeConflict && base !== null && base >= activeConflict.serverVersion) {
        return;
      }
      this.pendingStore.mark(slotIndex, base);
    } else if (!activeConflict) {
      this.pendingStore.clear(slotIndex);
    }
  }

  hasConflict(slotIndex?: 0 | 1 | 2): boolean {
    if (!this.conflict) return false;
    return slotIndex === undefined ? true : this.conflict.slotIndex === slotIndex;
  }

  /** 选角时发现本地有没传上去的进度、云端也在别处变过：进入冲突，等玩家选 */
  raiseConflict(info: SaveConflictInfo): void {
    if (this.frozen) return;
    this.clearTimers();
    this.bumpSlotGen(info.slotIndex);
    if (info.localBaseVersion !== undefined) {
      if (info.localBaseVersion === null) {
        this.versions.delete(info.slotIndex);
      } else {
        this.versions.set(info.slotIndex, info.localBaseVersion);
      }
    } else if (this.versions.get(info.slotIndex) === info.serverVersion) {
      // 防御：调用方先误把版本号设为 serverVersion 再报冲突时，绝不能让旧本地快照借用 serverVersion
      this.versions.delete(info.slotIndex);
    }
    this.conflict = info;
    this.dirtySlot = info.localSave;
    this.seqOf(info.localSave);
    this.snapshotBase.set(info.localSave, {
      gen: this.slotGen.get(info.slotIndex) ?? 0,
      version: this.versions.get(info.slotIndex),
    });
    this.status = 'conflict';
    this.lastError = null;
    this.emit();
  }

  /** 仅关闭当前冲突展示（如从选服页返回选角页或切换槽位），保留 localStorage 待传记录供下次选回该槽继续对账 */
  dismissConflict(slotIndex?: 0 | 1 | 2): void {
    if (!this.conflict) return;
    if (slotIndex !== undefined && this.conflict.slotIndex !== slotIndex) return;
    const targetSlot = this.conflict.slotIndex;
    this.clearTimers();
    this.bumpSlotGen(targetSlot);
    this.conflict = null;
    if (this.dirtySlot?.slotIndex === targetSlot) {
      this.dirtySlot = null;
    }
    if (this.queuedSlot?.slotIndex === targetSlot) {
      this.queuedSlot = null;
    }
    this.lastError = null;
    this.status = this.lastSyncedAt ? 'synced' : 'idle';
    this.emit();
  }

  /** 标记刚从云端载入且未发生改动的存档快照已与云端一致，避免关弹窗/切后台触发无意义重传 */
  markLoadedClean(slot: SaveSlot): void {
    if (this.frozen) return;
    if (this.conflict && this.conflict.slotIndex === slot.slotIndex) return;
    if (this.dirtySlot && this.dirtySlot.slotIndex === slot.slotIndex) return;
    this.seqOf(slot);
    this.markAcked(slot);
  }

  /** 被异地顶号或同浏览器新标签页接管后立即冻结：停掉所有计时器并拒绝一切云端写入 */
  freeze(reason?: string): void {
    this.bumpSyncEpoch();
    this.frozen = true;
    this.frozenReason = reason?.trim() || 'SESSION_FROZEN';
    this.clearTimers();
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.conflict = null;
    this.needsImmediateFollowUp = false;
    if (reason && reason.trim()) {
      this.lastError = reason.trim();
    }
    this.emit();
  }

  /** A deleted character can never be reconciled with its replacement. */
  handleRetiredSlot(
    err: unknown,
    slotIndex: 0 | 1 | 2,
    sentGen = this.slotGen.get(slotIndex) ?? 0,
  ): boolean {
    if (!isApiError(err) || err.status !== 412 || err.code !== 'SLOT_RETIRED') return false;
    if (this.frozen) return true;
    if ((this.slotGen.get(slotIndex) ?? 0) !== sentGen) {
      // A new character was loaded while this write was in flight. Discard
      // only the old queue, otherwise reconnect would freeze the new one too.
      const pending = this.dirtySlot;
      if (pending?.slotIndex === slotIndex && this.snapshotBase.get(pending)?.gen === sentGen) {
        this.clearTimers();
        this.dirtySlot = null;
        this.syncPendingStore(slotIndex);
      }
      if (this.status === 'syncing') {
        this.status = this.versions.has(slotIndex) ? 'synced' : 'idle';
        this.emit();
      }
      return true;
    }
    this.retiredSlot = slotIndex;
    this.status = 'idle';
    this.freeze(err.message);
    return true;
  }

  unfreeze(): void {
    if (!this.frozen || this.retiredSlot !== undefined) return;
    this.frozen = false;
    this.frozenReason = null;
    this.emit();
  }

  isFrozen(): boolean {
    return this.frozen;
  }

  setEnabled(enabled: boolean): void {
    if (enabled && this.retiredSlot !== undefined) return;
    this.enabled = enabled;
    if (enabled) {
      this.frozen = false;
      this.frozenReason = null;
    } else {
      this.clearTimers();
      this.emit();
    }
  }

  subscribe(listener: (snap: SaveSyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): SaveSyncSnapshot {
    const versions: Partial<Record<0 | 1 | 2, number>> = {};
    for (const [k, v] of this.versions) {
      versions[k] = v;
    }
    return {
      status: this.status,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      conflict: this.conflict,
      ...(this.retiredSlot !== undefined ? { retiredSlot: this.retiredSlot } : {}),
      versions,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private seqOf(slot: SaveSlot): number {
    let seq = this.snapshotSeq.get(slot);
    if (seq === undefined) {
      seq = ++this.snapshotCounter;
      this.snapshotSeq.set(slot, seq);
      this.snapshotBase.set(slot, {
        gen: this.slotGen.get(slot.slotIndex) ?? 0,
        version: this.versions.get(slot.slotIndex),
      });
    }
    return seq;
  }

  /** 上传时带的版本：快照产生后槽位没被重新载入，就用最新确认的版本；被重新载入过，就用它当初基于的版本 */
  private expectedVersionFor(slot: SaveSlot): number | undefined {
    this.seqOf(slot);
    const base = this.snapshotBase.get(slot);
    const gen = this.slotGen.get(slot.slotIndex) ?? 0;
    if (base && base.gen !== gen) return base.version;
    return this.versions.get(slot.slotIndex);
  }

  private markAcked(slot: SaveSlot): void {
    this.lastAckedBySlot.set(slot.slotIndex, slot);
  }

  /** 这份（或同槽位里比它新的一份）已经被服务器确认 */
  private isAcked(slot: SaveSlot): boolean {
    const acked = this.lastAckedBySlot.get(slot.slotIndex);
    return acked !== undefined && this.seqOf(acked) >= this.seqOf(slot);
  }

  private newest(a: SaveSlot | null, b: SaveSlot | null): SaveSlot | null {
    if (!a) return b;
    if (!b) return a;
    if (a.slotIndex !== b.slotIndex) return a;
    return this.seqOf(a) >= this.seqOf(b) ? a : b;
  }

  /** 一次上传结束后，还有更新的进度没传上去又没有计时，就接着安排 */
  private scheduleFollowUp(): void {
    if (this.pendingExternalCreditCount > 0) return;
    const immediate = this.needsImmediateFollowUp;
    this.needsImmediateFollowUp = false;
    const pending = this.dirtySlot;
    if (!pending || this.conflict || !this.enabled || this.frozen) return;
    if (this.isAcked(pending)) {
      this.dirtySlot = null;
      return;
    }
    if (immediate || this.needsEarlyForegroundFlush(pending)) {
      this.clearTimers();
      void this.flushSave(pending);
      return;
    }
    if (this.debounceTimer !== null) return;
    this.scheduleSave(pending);
  }

  /** 会话过期：停掉自动上传并清空内存脏快照（保留 localStorage 待传标记），防止切换账号后把旧账号快照传到新账号 */
  private handleUnauthorized(message: string): void {
    if (this.frozen) return;
    this.bumpSyncEpoch();
    this.enabled = false;
    this.clearTimers();
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.conflict = null;
    this.needsImmediateFollowUp = false;
    this.lastError = message;
    this.status = 'offline';
    this.emit();
    this.onUnauthorized?.();
  }

  /** 断网、服务器重启这类暂时的失败才自动重试；服务器明确拒收（4xx）不重试 */
  private static isTransient(err: unknown): boolean {
    if (!isApiError(err)) return true;
    return err.status === 0 || err.status >= 500 || err.status === 408 || err.status === 429;
  }

  /** 上传失败后退避重试，直到传上去；真冲突、未登录、已退出或冻结时不重试 */
  private scheduleRetry(): void {
    if (!this.enabled || this.frozen || this.conflict || this.dirtySlot === null) return;
    if (typeof window === 'undefined') return;
    const base = Math.min(SAVE_SYNC_RETRY_MAX_MS, SAVE_SYNC_RETRY_BASE_MS * 2 ** this.retryAttempt);
    const delay = base * (1 + Math.random() * 0.2);
    const retryAt = Date.now() + delay;
    // A playtime tick during the PUT may have scheduled a much later lazy save.
    if (this.debounceTimer !== null && this.timerDueAt <= retryAt) return;
    this.clearTimers();
    this.retryAttempt += 1;
    this.timerDueAt = retryAt;
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.flushSave();
    }, delay);
  }

  /** 网络恢复、回到前台、联机重连时调用：有没传上去的进度就立刻补传 */
  retryNow(): void {
    if (!this.enabled || this.frozen || this.conflict) return;
    if (this.dirtySlot === null && this.debounceTimer === null) return;
    if (
      this.dirtySlot !== null &&
      ((this.inFlight &&
        this.inFlightRequestActive &&
        !this.inFlightKeepalive &&
        this.inFlightTarget === this.dirtySlot) ||
        this.queuedRetryTarget === this.dirtySlot)
    ) {
      return;
    }
    this.clearTimers();
    this.retryAttempt = 0;
    const queuedTarget =
      this.dirtySlot !== null && (this.inFlight || this.pendingExternalCreditCount > 0)
        ? this.dirtySlot
        : null;
    if (queuedTarget) {
      this.queuedRetryTarget = queuedTarget;
    }
    void this.flushSaveInternal(undefined, queuedTarget ? { queuedRetryTarget: queuedTarget } : undefined);
  }

  /** 网络探活确认服务端已恢复且当前没有待传脏快照时，从离线态恢复到已同步态 */
  markOnlineRecovered(): void {
    if (!this.enabled || this.frozen || this.conflict) return;
    if (this.status !== 'offline') return;
    if (this.dirtySlot !== null) {
      // 若同一份快照刚刚已遭非瞬态 4xx 拒收，不因 /api/health 200 立即重发第二轮重复请求
      if (this.rejectedSave === this.dirtySlot) return;
      this.retryNow();
      return;
    }
    this.lastError = null;
    this.status = this.lastSyncedAt ? 'synced' : 'idle';
    this.emit();
  }

  reset(): void {
    this.resetEpoch += 1;
    this.bumpSyncEpoch();
    this.boundAccountId = null;
    this.rejectedSave = null;
    this.retiredSlot = undefined;
    this.clearTimers();
    ([0, 1, 2] as const).forEach((idx) => this.bumpSlotGen(idx));
    this.versions.clear();
    this.lastAckedBySlot.clear();
    this.baselines.clear();
    this.binaryEligibleSlots.clear();
    this.binaryProtocolSupported = null;
    this.writeTransportMode = 'patch';
    this.anomalyThrottleUntil.clear();
    this.anomalyFallbackSessionCount = 0;
    this.anomalyFailureSessionCount = 0;
    this.pageUnloading = false;
    this.lastWriteAttemptMeta = null;
    this.recentTabWrites.clear();
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.inFlight = null;
    this.inFlightRequestActive = false;
    this.inFlightKeepalive = false;
    this.inFlightTarget = null;
    this.inFlightSnapshot = null;
    this.inFlightExpectedVersion = undefined;
    this.inFlightBackupDispatched = false;
    this.queuedRetryTarget = null;
    this.needsImmediateFollowUp = false;
    this.expectedExternalCredits.clear();
    this.conflict = null;
    this.retryAttempt = 0;
    this.timerDueAt = 0;
    this.lastPutStartedAt = Number.NEGATIVE_INFINITY;
    this.lastSyncedAt = null;
    this.lastError = null;
    this.status = 'idle';
    this.enabled = false;
    this.frozen = false;
    this.frozenReason = null;
    this.emit();
  }

  private bumpSlotGen(slotIndex: 0 | 1 | 2): void {
    this.slotGen.set(slotIndex, (this.slotGen.get(slotIndex) ?? 0) + 1);
  }

  seedSlotVersions(slots: SaveSlotsTuple): void {
    ([0, 1, 2] as const).forEach((idx) => {
      this.bumpSlotGen(idx);
      const summary = slots[idx];
      if (summary) {
        this.versions.set(idx, summary.version);
      } else {
        this.versions.delete(idx);
      }
    });
    this.emit();
  }

  setSlotVersion(slotIndex: 0 | 1 | 2, version: number): void {
    this.bumpSlotGen(slotIndex);
    this.versions.set(slotIndex, version);
    if (this.status === 'idle') {
      this.status = 'synced';
    }
    this.emit();
  }

  /**
   * 服务端原子更新槽位（如官方邮件领奖直接入账珍珠/邮票、或服务端创建新槽位）后，
   * 立即同步最新云端版本号，避免下一次自动保存带着旧版本号触发误报 409。
   * 安全保护：
   *   - 页面冻结或该槽位已有未解决冲突时拒绝采纳；
   *   - 若服务端版本跨度 > 1（说明客户端漏掉了中间的外部改动），拒绝跳号采纳，返回 false 让上层通过正常 409 拉取完整云端存档；
   *   - 若传入 syncedSave：无待传改动则标为已确认，有待传改动则升级待传快照，下次补传不丢奖励。
   */
  adoptServerVersion(
    slotIndex: 0 | 1 | 2,
    version: number,
    syncedSave?: SaveSlot,
    serverStateHash?: string,
    opts?: { rejectIfDirty?: boolean },
  ): boolean {
    if (this.frozen) return false;
    if (!Number.isFinite(version) || version < 0) return false;
    if (this.conflict && this.conflict.slotIndex === slotIndex) return false;
    // Authoritative full-save receipts must NEVER clobber newer un-flushed or in-flight local writes.
    if (
      opts?.rejectIfDirty &&
      (this.inFlight ||
        (this.dirtySlot && this.dirtySlot.slotIndex === slotIndex) ||
        (this.queuedSlot && this.queuedSlot.slotIndex === slotIndex))
    ) {
      return false;
    }
    const prevVer = this.versions.get(slotIndex);
    if (prevVer !== undefined && (version < prevVer || version > prevVer + 1)) {
      return false;
    }
    this.versions.set(slotIndex, version);
    if (syncedSave && syncedSave.slotIndex === slotIndex) {
      this.seqOf(syncedSave);
      if (this.dirtySlot && this.dirtySlot.slotIndex === slotIndex) {
        this.dirtySlot = syncedSave;
      } else {
        this.markAcked(syncedSave);
      }
      this.syncPendingStore(slotIndex);
    }
    if (serverStateHash && syncedSave && syncedSave.slotIndex === slotIndex) {
      this.markCloudLoaded(syncedSave, version, serverStateHash);
    } else {
      // Server mutated payload_json (e.g. mail/visit credit) without returning stateHash:
      // drop cached binary baseline; next foreground scheduleSave/flush immediately rebuilds it via compressed SNJW.
      // Do NOT fire an unsolicited flush inside adoptServerVersion because multiple sequential credit
      // receipts (e.g. mail + visit) may be merged before the slot reaches the server's latest version.
      this.baselines.delete(slotIndex);
    }
    if (this.status === 'idle') {
      this.status = 'synced';
    }
    this.emit();
    return true;
  }

  private needsEarlyForegroundFlush(slot: SaveSlot): boolean {
    if (this.isBinaryActiveFor(slot.slotIndex)) {
      const base = this.baselines.get(slot.slotIndex);
      // 缺失二进制基线（如 adoptServerVersion 未带 stateHash 或 422 清理后）时立即在前台用压缩 SNJW 重建基线，
      // 防止玩家随后的关页 keepalive 因缺少基线被迫发未压缩大帧超 48 KiB 上限。
      if (!base) return true;
      if (base.save.quwanId !== slot.quwanId || base.save.createdAt !== slot.createdAt) return true;
      try {
        const probe = encodeDelta(base.save, slot, {
          expectedVersion: base.version,
          baseHashBytes: ZERO_HASH_8,
          targetHashBytes: ZERO_HASH_8,
          clientWriteId: ZERO_WRITE_ID_16,
          compress: false,
        });
        return probe.frame.byteLength >= SAVE_SYNC_EARLY_FLUSH_DELTA_BYTES;
      } catch {
        return true;
      }
    }
    // JSON 模式体积超过 48 KiB 时关页 keepalive 无法安全承载，活跃态提前走 gzip 前台刷盘
    try {
      const jsonBytes = utf8ByteLength(
        JSON.stringify({ save: slot, expectedVersion: this.expectedVersionFor(slot) }),
      );
      return jsonBytes > SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES;
    } catch {
      return false;
    }
  }

  /**
   * 关页时若有一笔非 keepalive 的前台二进制写入仍在途，尝试以完全相同的 clientWriteId
   * 同步发出一笔 <= 48 KiB 的幂等 keepalive 备份；若超限或处于 JSON 模式则返回 false，
   * 交由 beforeunload 提示玩家稍候再关页。
   */
  private tryDispatchIdempotentKeepaliveBackup(target: SaveSlot): boolean {
    if (this.inFlightBackupDispatched) return true;
    if (!this.isBinaryActiveFor(target.slotIndex)) return false;
    const binding = this.captureWriteBinding();
    if (!this.isWriteBindingValid(binding)) return false;
    const expectedVersion = this.inFlightExpectedVersion;
    const snapshot = this.inFlightSnapshot ?? target;
    const writeId = this.getWriteIdFor(target);
    const writeIdHex = bytesToHex(writeId);
    const base = this.baselines.get(snapshot.slotIndex);
    const canDelta =
      this.writeTransportMode === 'patch' &&
      base !== undefined &&
      expectedVersion !== undefined &&
      expectedVersion > 0 &&
      base.version === expectedVersion &&
      base.save.quwanId === snapshot.quwanId &&
      base.save.createdAt === snapshot.createdAt;

    if (canDelta && expectedVersion !== undefined) {
      try {
        const deltaEncoded = encodeDelta(base.save, snapshot, {
          expectedVersion,
          clientWriteId: writeId,
          baseHashBytes: hexToBytes(base.stateHashHex, 8),
          compress: false,
        });
        if (deltaEncoded.frame.byteLength <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES) {
          this.inFlightBackupDispatched = true;
          this.recordTabWrite(writeIdHex, snapshot.slotIndex, deltaEncoded.targetHashHex);
          void patchSaveDelta(snapshot.slotIndex, deltaEncoded.frame, {
            keepalive: true,
            accountId: binding.accountId,
            accountEpoch: binding.pageAccountEpoch,
          }).catch(() => {});
          return true;
        }
      } catch {
        // Fall through to uncompressed snapshot backup
      }
    }

    try {
      const snapEncoded = encodeSnapshot(snapshot, { compress: false });
      if (snapEncoded.frame.byteLength <= SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES) {
        this.inFlightBackupDispatched = true;
        this.recordTabWrite(writeIdHex, snapshot.slotIndex, snapEncoded.stateHashHex);
        const meta = {
          expectedVersion,
          clientWriteId: writeIdHex,
          stateHash: snapEncoded.stateHashHex,
        };
        const reqOpts = {
          keepalive: true,
          accountId: binding.accountId,
          accountEpoch: binding.pageAccountEpoch,
        };
        const dispatch =
          this.writeTransportMode === 'post'
            ? postSaveSnapshot(snapshot.slotIndex, snapEncoded.frame, meta, reqOpts)
            : putSaveSnapshot(snapshot.slotIndex, snapEncoded.frame, meta, reqOpts);
        void dispatch.catch(() => {});
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  /**
   * 普通改动按 SAVE_SYNC_DEBOUNCE_MS 防抖上传。
   * lazy（只改了走路位置）不另起短计时：已有计时就搭它的车，否则最多等 SAVE_SYNC_LAZY_MS。
   * 活跃态缺失二进制基线、累积增量达到 32 KiB 或 JSON 超 48 KiB 时提前走前台刷盘，防止关页 keepalive 超限丢档。
   */
  scheduleSave(slot: SaveSlot, opts?: { lazy?: boolean }): void {
    if (!this.enabled || this.frozen) return;
    this.seqOf(slot);
    this.dirtySlot = slot;
    this.syncPendingStore(slot.slotIndex);
    if (this.conflict) {
      // Pause auto-sync until conflict is explicitly resolved
      this.clearTimers();
      return;
    }
    const lazy = Boolean(opts?.lazy);
    if (!lazy && this.needsEarlyForegroundFlush(slot)) {
      if (this.inFlight) {
        this.needsImmediateFollowUp = true;
      } else {
        this.clearTimers();
        void this.flushSave(slot);
        return;
      }
    }
    if (lazy && this.debounceTimer !== null) return;
    const now = Date.now();
    // 普通改动：至少等防抖，且离上一次上传不少于最小间隔；已经有更早到点的计时就搭它的车（到点时传最新一份）
    const dueAt = lazy
      ? now + SAVE_SYNC_LAZY_MS
      : Math.max(now + SAVE_SYNC_DEBOUNCE_MS, this.lastPutStartedAt + SAVE_SYNC_MIN_INTERVAL_MS);
    if (!lazy && this.debounceTimer !== null && this.timerDueAt <= dueAt) return;
    this.clearTimers();
    if (typeof window !== 'undefined') {
      this.timerDueAt = dueAt;
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.flushSave();
      }, dueAt - now);
    }
  }

  // Mail and visit credits also advance the save version. Let ordinary
  // debounced saves wait for their receipt, just as they wait for another PUT.
  // The callback must merge synchronously; flush only after this method returns.
  async runSlotCredit<T>(request: () => Promise<T>, accept: (result: T) => void): Promise<T> {
    if (this.inFlight || !this.enabled || this.frozen || this.conflict) {
      throw new Error('请稍后再试。');
    }
    const binding = this.captureWriteBinding();
    const checkSession = () => {
      if (!this.enabled || !this.isWriteBindingValid(binding)) throw new Error('训练师已切换。');
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = Promise.race([
      Promise.resolve().then(() => {
        checkSession();
        return request();
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待回信超时。')), 15_000);
      }),
    ]);
    const pending = reply.then(() => true, () => false);
    this.inFlight = pending;
    try {
      const result = await reply;
      checkSession();
      accept(result);
      return result;
    } finally {
      clearTimeout(timer);
      if (this.inFlight === pending) {
        this.inFlight = null;
        this.scheduleFollowUp();
      }
    }
  }

  private hasExpectedExternalCredit(slotIndex: 0 | 1 | 2, serverVersion: number): boolean {
    for (const entry of this.expectedExternalCredits.values()) {
      if (entry.slotIndex === slotIndex && entry.version === serverVersion) {
        return true;
      }
    }
    return false;
  }

  /**
   * 串行对齐服务端异步入账（如 WS 城镇留影切磋结算发放珍珠）与本地 saveSync 版本号：
   * - 若当前有在途 HTTP 保存（inFlight），暂停后续自动刷盘并等待在途请求完成；
   * - 若在途保存恰好因本次入账（V -> V+1）触发 409 VERSION_CONFLICT（localBaseVersion === receipt.version - 1 且 serverVersion === receipt.version），
   *   在确认两者之间不存在任何第三方写入后，自动清除该假冲突、将奖励合入当前本地快照并用新版本补传；
   * - 常规路径下（known + 1 === receipt.version）原子采用版本号并合入奖励，保留未落库的本地进度。
   */
  async applyExternalSlotCredit(
    receipt: { slotIndex: 0 | 1 | 2; version: number; pearls: number; stamps: number },
    award: { pearls: number; stamps: number },
    getCurrentSave: () => SaveSlot | null,
    onApplied: (nextSave: SaveSlot) => void,
  ): Promise<'applied' | 'already_applied' | 'stale_or_mismatch'> {
    if (this.frozen) return 'stale_or_mismatch';
    const token = Symbol();
    this.expectedExternalCredits.set(token, {
      slotIndex: receipt.slotIndex,
      version: receipt.version,
    });
    this.pendingExternalCreditCount += 1;
    this.clearTimers();

    const binding = this.captureWriteBinding();
    const gen = this.slotGen.get(receipt.slotIndex) ?? 0;

    const runWork = async (): Promise<'applied' | 'already_applied' | 'stale_or_mismatch'> => {
      try {
        while (this.inFlight) {
          await this.inFlight.catch(() => false);
          if (
            !this.isWriteBindingValid(binding) ||
            (this.slotGen.get(receipt.slotIndex) ?? 0) !== gen
          ) {
            return 'stale_or_mismatch';
          }
        }
        if (
          !this.isWriteBindingValid(binding) ||
          (this.slotGen.get(receipt.slotIndex) ?? 0) !== gen
        ) {
          return 'stale_or_mismatch';
        }

        const cur = getCurrentSave();
        if (!cur || cur.slotIndex !== receipt.slotIndex) return 'stale_or_mismatch';

        // If an in-flight save returned 409 immediately before this WS credit arrived,
        // strict monotonic version (+1) proves no other write occurred between V and V+1.
        const activeConflict = this.conflict;
        if (activeConflict) {
          if (
            activeConflict.slotIndex === receipt.slotIndex &&
            activeConflict.serverVersion === receipt.version &&
            activeConflict.localBaseVersion === receipt.version - 1 &&
            activeConflict.serverSave.pearls === receipt.pearls &&
            activeConflict.serverSave.stamps === receipt.stamps
          ) {
            const next: SaveSlot = {
              ...cur,
              pearls: cur.pearls + award.pearls,
              stamps: cur.stamps + award.stamps,
              updatedAt: new Date().toISOString(),
            };
            this.conflict = null;
            this.versions.set(receipt.slotIndex, receipt.version);
            this.baselines.delete(receipt.slotIndex);
            this.seqOf(next);
            this.dirtySlot = next;
            this.syncPendingStore(receipt.slotIndex);
            this.lastError = null;
            this.status = this.lastSyncedAt ? 'synced' : 'idle';
            this.needsImmediateFollowUp = true;
            this.emit();
            onApplied(next);
            return 'applied';
          }
          return 'stale_or_mismatch';
        }

        const known = this.versions.get(receipt.slotIndex);
        if (known === undefined) return 'stale_or_mismatch';
        if (receipt.version <= known) return 'already_applied';
        if (receipt.version !== known + 1) return 'stale_or_mismatch';

        const hadDirty = Boolean(
          this.dirtySlot &&
          this.dirtySlot.slotIndex === receipt.slotIndex &&
          !this.isAcked(this.dirtySlot),
        );
        const next: SaveSlot = {
          ...cur,
          pearls: cur.pearls + award.pearls,
          stamps: cur.stamps + award.stamps,
          updatedAt: new Date().toISOString(),
        };
        if (!this.adoptServerVersion(receipt.slotIndex, receipt.version, next)) {
          return 'stale_or_mismatch';
        }
        if (hadDirty) {
          this.needsImmediateFollowUp = true;
        }
        onApplied(next);
        return 'applied';
      } finally {
        this.expectedExternalCredits.delete(token);
        this.pendingExternalCreditCount = Math.max(0, this.pendingExternalCreditCount - 1);
        if (this.pendingExternalCreditCount === 0 && !this.inFlight) {
          this.scheduleFollowUp();
        }
      }
    };

    const prevTail = this.externalCreditTail;
    const runPromise =
      this.pendingExternalCreditCount === 1 && !this.inFlight
        ? runWork()
        : prevTail.catch(() => {}).then(() => runWork());
    this.externalCreditTail = runPromise.then(
      () => {},
      () => {},
    );
    return runPromise;
  }

  async flushSave(
    explicitSlot?: SaveSlot | null,
    opts?: { keepalive?: boolean },
  ): Promise<boolean> {
    return this.flushSaveInternal(explicitSlot, opts);
  }

  private async flushSaveInternal(
    explicitSlot?: SaveSlot | null,
    opts?: { keepalive?: boolean; queuedRetryTarget?: SaveSlot },
  ): Promise<boolean> {
    const ownedQueuedRetry = opts?.queuedRetryTarget ?? null;
    const queuedEpoch = this.syncEpoch;
    const releaseQueuedRetry = () => {
      if (
        ownedQueuedRetry &&
        this.syncEpoch === queuedEpoch &&
        this.queuedRetryTarget === ownedQueuedRetry
      ) {
        this.queuedRetryTarget = null;
      }
    };
    if (!this.enabled || this.frozen) {
      releaseQueuedRetry();
      return false;
    }

    // 都是整份存档：传编号最大（最新）的那份就包含了更早的所有进度。先给已在排队的编号，再给新来的
    if (this.dirtySlot) this.seqOf(this.dirtySlot);
    if (explicitSlot) this.seqOf(explicitSlot);
    const target = this.newest(explicitSlot ?? null, this.dirtySlot);
    if (!target) {
      releaseQueuedRetry();
      return true;
    }
    if (!this.dirtySlot || this.dirtySlot.slotIndex === target.slotIndex) this.dirtySlot = target;

    if (this.conflict) {
      releaseQueuedRetry();
      return false;
    }
    if (this.isAcked(target)) {
      if (this.dirtySlot === target) this.dirtySlot = null;
      releaseQueuedRetry();
      return true;
    }
    // 直接调用 flushSaveNow(updated)（如战斗结算、切图、泡汤结束）不经过 scheduleSave，
    // 上传前也必须把待传基准版本写入 pendingSync，防止断网或 401 后刷新丢失刚结算的进度
    this.syncPendingStore(target.slotIndex);

    if (opts?.keepalive) {
      // Avoid racing an already in-flight save with the exact same expectedVersion
      if (this.inFlight) {
        // 不动计时：在途请求回来后由计时或续传带上这份
        return false;
      }
      this.clearTimers();
      const expectedVersion = this.expectedVersionFor(target);
      const sentGen = this.slotGen.get(target.slotIndex) ?? 0;
      const binding = this.captureWriteBinding();
      if (!this.isWriteBindingValid(binding)) return false;
      let kp: Promise<boolean> | null = null;
      let finished = false;
      let active = true;
      const keepaliveRun = async (): Promise<boolean> => {
        try {
          if (!this.isWriteBindingValid(binding)) return false;
          const { res, sentSnapshot, sentStateHashHex } = await this.sendSavePayload(
            target,
            expectedVersion,
            {
              keepalive: true,
              onTransportKeepalive: (actualKeepalive) => {
                if (active && (!kp || this.inFlight === kp)) {
                  this.inFlightKeepalive = actualKeepalive;
                }
              },
            },
            binding,
          );
          if (!this.isWriteBindingValid(binding)) return false;
          if ((this.slotGen.get(target.slotIndex) ?? 0) !== sentGen) {
            return false;
          }
          this.versions.set(target.slotIndex, res.version);
          this.markAcked(target);
          this.commitBaselineAfterAck(target, res, sentSnapshot, sentStateHashHex);
          if (this.dirtySlot && this.isAcked(this.dirtySlot)) {
            this.dirtySlot = null;
          }
          this.syncPendingStore(target.slotIndex);
          this.retryAttempt = 0;
          this.lastSyncedAt = res.updatedAt;
          this.lastError = null;
          this.inFlightRequestActive = false;
          this.status = 'synced';
          this.emit();
          return true;
        } catch (err) {
          if (err instanceof StaleSyncSessionError || !this.isWriteBindingValid(binding)) return false;
          if (isApiError(err)) {
            if (err.status === 412 && err.code === 'SLOT_RETIRED') {
              if (!kp || this.inFlight === kp) this.inFlightRequestActive = false;
              if (this.handleRetiredSlot(err, target.slotIndex, this.snapshotBase.get(target)?.gen ?? sentGen)) return false;
            }
            if (err.status === 401) {
              this.inFlightRequestActive = false;
              this.handleUnauthorized(err.message);
              return false;
            }
            if (
              err.status === 409 &&
              err.conflict &&
              (this.slotGen.get(target.slotIndex) ?? 0) === sentGen
            ) {
              const serverSave = ensureV3State(err.conflict.save);
              if (
                err.conflict.error === 'VERSION_CONFLICT' &&
                expectedVersion !== undefined &&
                expectedVersion > 0 &&
                err.conflict.serverVersion === expectedVersion + 1 &&
                this.hasExpectedExternalCredit(target.slotIndex, err.conflict.serverVersion)
              ) {
                // Defer to the queued applyExternalSlotCredit reconciliation without flashing a false 409 conflict
                this.inFlightRequestActive = false;
                return false;
              }
              if (this.isSelfAuthoredConflict(target.slotIndex, expectedVersion, err.conflict)) {
                this.versions.set(target.slotIndex, err.conflict.serverVersion);
                this.baselines.delete(target.slotIndex);
                this.snapshotBase.set(target, {
                  gen: this.slotGen.get(target.slotIndex) ?? 0,
                  version: err.conflict.serverVersion,
                });
                this.inFlightRequestActive = false;
                this.scheduleRetry();
                return false;
              }
              this.conflict = {
                slotIndex: target.slotIndex,
                serverVersion: err.conflict.serverVersion,
                updatedAt: err.conflict.updatedAt,
                serverSave,
                localSave: target,
                localBaseVersion: expectedVersion ?? null,
                ...(err.conflict.serverHash ? { serverHash: err.conflict.serverHash } : {}),
              };
              this.lastError = err.message;
              this.inFlightRequestActive = false;
              this.status = 'conflict';
              this.emit();
              return false;
            }
          }
          this.reportTerminalWriteFailure(target.slotIndex, err, { keepalive: true });
          this.inFlightRequestActive = false;
          if (SaveSyncManager.isTransient(err)) this.scheduleRetry();
          return false;
        } finally {
          active = false;
          finished = true;
          if (kp && this.inFlight === kp) {
            this.clearInFlight();
          }
        }
      };
      this.inFlightKeepalive = false;
      this.inFlightRequestActive = true;
      this.inFlightTarget = target;
      this.inFlightExpectedVersion = expectedVersion;
      this.inFlightBackupDispatched = false;
      kp = keepaliveRun();
      if (finished) {
        this.clearInFlight();
      } else {
        this.inFlight = kp;
      }
      const ok = await kp;
      this.scheduleFollowUp();
      return ok;
    }

    if (this.inFlight || this.pendingExternalCreditCount > 0) {
      // 等在途的请求与服务端入账对账结束，再看自己这份有没有被（更新的一份）带上去；没有就把最新的一份传上去
      const binding = this.captureWriteBinding();
      const generation = this.slotGen.get(target.slotIndex);
      try {
        while (this.inFlight || this.pendingExternalCreditCount > 0) {
          if (this.inFlight) {
            await this.inFlight.catch(() => false);
          } else {
            await this.externalCreditTail.catch(() => {});
          }
          if (!this.isWriteBindingValid(binding) || generation !== this.slotGen.get(target.slotIndex)) return false;
        }
      } finally {
        releaseQueuedRetry();
      }
      if (!this.enabled || this.frozen || this.conflict) return false;
      if (this.isAcked(target)) return true;
      return await this.flushSave(this.newest(target, this.dirtySlot));
    }
    releaseQueuedRetry();
    this.clearTimers();

    const binding = this.captureWriteBinding();
    if (!this.isWriteBindingValid(binding)) return false;
    let promise: Promise<boolean> | null = null;
    let finished = false;
    const runAttempt = async (allowSelfConflictRetry: boolean): Promise<boolean> => {
      if (!this.isWriteBindingValid(binding)) return false;
      // 断线后的重试期间保持「离线」，直到真的传上去，界面不在离线和同步之间来回跳
      if (this.status !== 'offline') {
        this.status = 'syncing';
        this.lastError = null;
        this.emit();
      }

      const expectedVersion = this.expectedVersionFor(target);
      this.inFlightExpectedVersion = expectedVersion;
      const sentGen = this.slotGen.get(target.slotIndex) ?? 0;
      this.lastPutStartedAt = Date.now();
      try {
        const { res, sentSnapshot, sentStateHashHex } = await this.sendSavePayload(
          target,
          expectedVersion,
          { keepalive: false },
          binding,
        );
        if (!this.isWriteBindingValid(binding)) return false;
        if ((this.slotGen.get(target.slotIndex) ?? 0) !== sentGen) {
          return false;
        }
        this.versions.set(target.slotIndex, res.version);
        this.markAcked(target);
        this.commitBaselineAfterAck(target, res, sentSnapshot, sentStateHashHex);
        if (this.dirtySlot === target || (this.dirtySlot && this.isAcked(this.dirtySlot))) {
          this.dirtySlot = null;
        }
        this.syncPendingStore(target.slotIndex);
        this.retryAttempt = 0;
        this.rejectedSave = null;
        this.pageUnloading = false;
        this.lastSyncedAt = res.updatedAt;
        this.lastError = null;
        this.inFlightRequestActive = false;
        this.status = 'synced';
        this.emit();
        return true;
      } catch (err) {
        if (err instanceof StaleSyncSessionError || !this.isWriteBindingValid(binding)) return false;
        if (isApiError(err)) {
          if (err.status === 412 && err.code === 'SLOT_RETIRED') {
            if (!promise || this.inFlight === promise) this.inFlightRequestActive = false;
            if (this.handleRetiredSlot(err, target.slotIndex, this.snapshotBase.get(target)?.gen ?? sentGen)) return false;
          }
          if (err.status === 409 && err.conflict) {
            if ((this.slotGen.get(target.slotIndex) ?? 0) !== sentGen) {
              return false;
            }
            const serverSave = ensureV3State(err.conflict.save);
            if (
              err.conflict.error === 'VERSION_CONFLICT' &&
              expectedVersion !== undefined &&
              expectedVersion > 0 &&
              err.conflict.serverVersion === expectedVersion + 1 &&
              this.hasExpectedExternalCredit(target.slotIndex, err.conflict.serverVersion)
            ) {
              // Defer to the queued applyExternalSlotCredit reconciliation without flashing a false 409 conflict
              return false;
            }
            // 仅当服务端返回的 (serverWriteId, serverWriteHash/serverHash) 与本标签页发出的写入完全匹配，
            // 且冲突类型为 VERSION_CONFLICT（绝非 BASE_HASH_MISMATCH / IDEMPOTENCY_CONFLICT / 建角）时才认领重试一次。
            if (
              allowSelfConflictRetry &&
              this.isSelfAuthoredConflict(target.slotIndex, expectedVersion, err.conflict)
            ) {
              this.versions.set(target.slotIndex, err.conflict.serverVersion);
              this.baselines.delete(target.slotIndex);
              this.snapshotBase.set(target, {
                gen: this.slotGen.get(target.slotIndex) ?? 0,
                version: err.conflict.serverVersion,
              });
              return await runAttempt(false);
            }
            this.conflict = {
              slotIndex: target.slotIndex,
              serverVersion: err.conflict.serverVersion,
              updatedAt: err.conflict.updatedAt,
              serverSave,
              localSave: target,
              localBaseVersion: expectedVersion ?? null,
              ...(err.conflict.serverHash ? { serverHash: err.conflict.serverHash } : {}),
            };
            this.lastError = err.message;
            this.inFlightRequestActive = false;
            this.status = 'conflict';
            this.emit();
            return false;
          }
          if (err.status === 401) {
            this.inFlightRequestActive = false;
            this.handleUnauthorized(err.message);
            return false;
          }
          this.lastError = err.message;
        } else {
          this.lastError = '网络有点慢，进度已暂时留在这台电脑上啦';
        }
        this.reportTerminalWriteFailure(target.slotIndex, err);
        const retry = SaveSyncManager.isTransient(err);
        this.rejectedSave = retry ? null : target;
        this.inFlightRequestActive = false;
        this.status = 'offline';
        if (retry) this.scheduleRetry();
        this.emit();
        return false;
      }
    };

    const run = async (): Promise<boolean> => {
      try {
        return await runAttempt(true);
      } finally {
        finished = true;
        if (promise && this.inFlight === promise) {
          this.clearInFlight();
        }
      }
    };

    this.inFlightKeepalive = false;
    this.inFlightRequestActive = true;
    this.inFlightTarget = target;
    this.inFlightExpectedVersion = this.expectedVersionFor(target);
    this.inFlightBackupDispatched = false;
    promise = run();
    if (finished) {
      this.clearInFlight();
    } else {
      this.inFlight = promise;
    }
    const ok = await promise;
    if (ok) this.scheduleFollowUp();
    return ok;
  }

  async syncCreateSlot(
    slotIndex: 0 | 1 | 2,
    save: SaveSlot,
  ): Promise<
    | { ok: true; version: number; updatedAt: string }
    | { ok: false; error: string; conflict?: SaveConflictInfo }
  > {
    if (this.frozen) {
      return { ok: false, error: this.frozenReason ?? '当前页面已暂停保存' };
    }
    this.clearTimers();
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.conflict = null;
    this.status = 'syncing';
    this.lastError = null;
    this.emit();

    const sentGen = this.slotGen.get(slotIndex) ?? 0;
    const binding = this.captureWriteBinding();
    try {
      const { res, sentSnapshot, sentStateHashHex } = await this.sendSavePayload(
        save,
        0,
        { keepalive: false },
        binding,
      );
      if (!this.isWriteBindingValid(binding)) {
        return { ok: false, error: this.frozenReason ?? '当前页面已暂停保存' };
      }
      this.bumpSlotGen(slotIndex);
      this.versions.set(slotIndex, res.version);
      this.seqOf(save);
      this.markAcked(save);
      this.commitBaselineAfterAck(save, res, sentSnapshot, sentStateHashHex);
      this.syncPendingStore(slotIndex);
      this.lastSyncedAt = res.updatedAt;
      this.status = 'synced';
      this.emit();
      return { ok: true, version: res.version, updatedAt: res.updatedAt };
    } catch (err) {
      if (err instanceof StaleSyncSessionError || !this.isWriteBindingValid(binding)) {
        return { ok: false, error: this.frozenReason ?? '当前页面已暂停保存' };
      }
      if (isApiError(err)) {
        if (this.handleRetiredSlot(err, slotIndex, sentGen)) return { ok: false, error: err.message };
        if (err.status === 409 && err.conflict) {
          const conflictInfo: SaveConflictInfo = {
            slotIndex,
            serverVersion: err.conflict.serverVersion,
            updatedAt: err.conflict.updatedAt,
            serverSave: ensureV3State(err.conflict.save),
            localSave: save,
            localBaseVersion: 0,
          };
          this.bumpSlotGen(slotIndex);
          this.versions.set(slotIndex, 0);
          this.conflict = conflictInfo;
          this.dirtySlot = save;
          this.seqOf(save);
          this.status = 'conflict';
          this.lastError = err.message;
          this.emit();
          return { ok: false, error: err.message, conflict: conflictInfo };
        }
        if (err.status === 401) {
          this.handleUnauthorized(err.message);
          return { ok: false, error: err.message };
        }
        this.reportTerminalWriteFailure(slotIndex, err);
        this.status = 'offline';
        this.lastError = err.message;
        this.emit();
        this.keepCreatePending(slotIndex, save);
        return { ok: false, error: err.message };
      }
      this.reportTerminalWriteFailure(slotIndex, err);
      this.status = 'offline';
      this.lastError = '创建角色失败，请检查网络后再试';
      this.emit();
      this.keepCreatePending(slotIndex, save);
      return { ok: false, error: this.lastError };
    }
  }

  /** 建角那一下没传上去：留作待传，之后补传仍要求这个槽是空的（expectedVersion 0），不会盖掉别处建的角色 */
  private keepCreatePending(slotIndex: 0 | 1 | 2, save: SaveSlot): void {
    if (!this.enabled || this.frozen) return;
    this.versions.set(slotIndex, 0);
    this.seqOf(save);
    this.dirtySlot = this.newest(save, this.dirtySlot);
    this.syncPendingStore(slotIndex);
    this.scheduleRetry();
  }

  async syncDeleteSlot(slotIndex: 0 | 1 | 2, expected?: SaveSlotSummary): Promise<boolean> {
    if (this.frozen) return false;
    const binding = this.captureWriteBinding();
    const generation = this.slotGen.get(slotIndex);
    await deleteSaveSlot(slotIndex, expected, {
      accountId: binding.accountId,
      accountEpoch: binding.pageAccountEpoch,
    });
    if (!this.isWriteBindingValid(binding) || generation !== this.slotGen.get(slotIndex)) return false;
    this.bumpSlotGen(slotIndex);
    this.clearTabWritesForSlot(slotIndex);
    if (this.dirtySlot?.slotIndex === slotIndex) {
      this.clearTimers();
      this.dirtySlot = null;
    }
    if (this.queuedSlot?.slotIndex === slotIndex) {
      this.queuedSlot = null;
    }
    if (this.conflict?.slotIndex === slotIndex) {
      this.conflict = null;
      if (this.status === 'conflict') {
        this.status = 'synced';
      }
    }
    this.versions.delete(slotIndex);
    this.lastAckedBySlot.delete(slotIndex);
    this.baselines.delete(slotIndex);
    this.binaryEligibleSlots.delete(slotIndex);
    this.pendingStore?.clear(slotIndex);
    this.emit();
    return true;
  }

  resolveConflictUseServer(): SaveSlot | null {
    const active = this.conflict;
    if (!active) return null;
    this.clearTimers();
    // 抬高槽位代次并赋予 serverSave 新的最高序号：
    // 冲突解决前留在内存/闭包里的任何旧快照都会被判定为已过期（直接丢弃），且即使被强传也绝不能借用 serverVersion
    this.bumpSlotGen(active.slotIndex);
    this.clearTabWritesForSlot(active.slotIndex);
    this.versions.set(active.slotIndex, active.serverVersion);
    this.conflict = null;
    this.dirtySlot = null;
    this.queuedSlot = null;
    this.snapshotSeq.set(active.serverSave, ++this.snapshotCounter);
    this.snapshotBase.set(active.serverSave, {
      gen: this.slotGen.get(active.slotIndex) ?? 0,
      version: active.serverVersion,
    });
    this.markAcked(active.serverSave);
    if (active.serverHash) {
      this.markCloudLoaded(active.serverSave, active.serverVersion, active.serverHash);
    } else {
      this.baselines.delete(active.slotIndex);
    }
    this.syncPendingStore(active.slotIndex);
    this.lastSyncedAt = active.updatedAt;
    this.lastError = null;
    this.status = 'synced';
    this.emit();
    return active.serverSave;
  }

  async resolveConflictOverwriteServer(latestSave?: SaveSlot | null): Promise<SaveSlot | null> {
    if (this.frozen) return null;
    const active = this.conflict;
    if (!active) return null;
    const sentGen = this.slotGen.get(active.slotIndex) ?? 0;
    const binding = this.captureWriteBinding();
    const candidate =
      latestSave && latestSave.slotIndex === active.slotIndex
        ? latestSave
        : this.dirtySlot && this.dirtySlot.slotIndex === active.slotIndex
          ? this.dirtySlot
          : active.localSave;
    this.status = 'syncing';
    this.lastError = null;
    this.emit();
    this.seqOf(candidate);

    try {
      // Force full snapshot overwrite when resolving a conflict (never diff against stale baseline)
      this.baselines.delete(active.slotIndex);
      const { res, sentSnapshot, sentStateHashHex } = await this.sendSavePayload(
        candidate,
        active.serverVersion,
        { keepalive: false },
        binding,
      );
      if (!this.isWriteBindingValid(binding)) return null;
      this.versions.set(active.slotIndex, res.version);
      this.markAcked(candidate);
      this.commitBaselineAfterAck(candidate, res, sentSnapshot, sentStateHashHex);
      this.conflict = null;
      // 等回包期间又有新进度：留着接着传，不当成已保存
      if (this.dirtySlot && this.isAcked(this.dirtySlot)) this.dirtySlot = null;
      this.syncPendingStore(active.slotIndex);
      this.queuedSlot = null;
      this.lastSyncedAt = res.updatedAt;
      this.lastError = null;
      this.status = 'synced';
      this.emit();
      this.scheduleFollowUp();
      return candidate;
    } catch (err) {
      if (err instanceof StaleSyncSessionError || !this.isWriteBindingValid(binding)) return null;
      if (this.handleRetiredSlot(err, active.slotIndex, sentGen)) return null;
      if (isApiError(err) && err.status === 401) {
        this.handleUnauthorized(err.message);
        return null;
      }
      if (isApiError(err) && err.status === 409 && err.conflict) {
        this.conflict = {
          slotIndex: active.slotIndex,
          serverVersion: err.conflict.serverVersion,
          updatedAt: err.conflict.updatedAt,
          serverSave: ensureV3State(err.conflict.save),
          localSave: candidate,
          localBaseVersion: active.serverVersion,
        };
        this.status = 'conflict';
        this.lastError = err.message;
        this.emit();
        return null;
      }
      this.reportTerminalWriteFailure(active.slotIndex, err);
      this.status = 'offline';
      this.lastError = isApiError(err) ? err.message : '保存进度失败，请稍后重试';
      this.emit();
      return null;
    }
  }

  /** Wait through transient failures only. A newer snapshot may come from a
   * different operation, so its sequence alone cannot prove this change. */
  async confirmCheckpoint(slot: SaveSlot, includes: (saved: SaveSlot) => boolean): Promise<boolean> {
    const epoch = this.resetEpoch;
    const gen = this.slotGen.get(slot.slotIndex);
    const invalid = () => this.frozen || !this.enabled || this.conflict !== null ||
      this.resetEpoch !== epoch || this.slotGen.get(slot.slotIndex) !== gen;
    if (invalid()) return false;
    const seq = this.seqOf(slot);
    return new Promise(resolve => {
      const finish = (ok: boolean) => {
        this.listeners.delete(inspect);
        resolve(ok);
      };
      const inspect = () => {
        if (invalid()) return finish(false);
        const ack = this.lastAckedBySlot.get(slot.slotIndex);
        if (ack && this.seqOf(ack) >= seq) return finish(includes(ack));
        if (this.rejectedSave?.slotIndex === slot.slotIndex && this.seqOf(this.rejectedSave) >= seq) {
          return finish(false);
        }
        if (this.dirtySlot?.slotIndex !== slot.slotIndex || !includes(this.dirtySlot)) finish(false);
      };
      this.listeners.add(inspect);
      void this.flushSave(slot).then(inspect, () => finish(false));
    });
  }

  async flushSaveNow(explicitSlot?: SaveSlot | null): Promise<boolean> {
    if (this.frozen) return false;
    return this.flushSave(explicitSlot);
  }

  private hasUnackedChanges(latestSave?: SaveSlot | null): boolean {
    if (this.dirtySlot !== null || this.debounceTimer !== null) return true;
    return Boolean(latestSave && latestSave !== this.lastAckedBySlot.get(latestSave.slotIndex));
  }

  /** 最新一份还没被服务器确认才立即上传；已经确认过就什么都不发 */
  async flushIfDirty(latestSave?: SaveSlot | null): Promise<boolean> {
    if (this.frozen) return false;
    if (!this.hasUnackedChanges(latestSave)) return true;
    return this.flushSave(latestSave ?? this.dirtySlot);
  }

  flushOnUnload(latestSave?: SaveSlot | null): boolean {
    if (!this.enabled || this.frozen || this.conflict) return false;
    if (!this.hasUnackedChanges(latestSave)) return false;
    if (this.dirtySlot) this.seqOf(this.dirtySlot);
    if (latestSave) this.seqOf(latestSave);
    const latest = this.newest(latestSave ?? null, this.dirtySlot);
    if (!latest) return false;
    if (!this.dirtySlot || this.dirtySlot.slotIndex === latest.slotIndex) {
      this.dirtySlot = latest;
    }
    this.syncPendingStore(latest.slotIndex);
    if (this.inFlight || this.pendingExternalCreditCount > 0) {
      if (this.inFlightKeepalive && this.pendingExternalCreditCount === 0) {
        return this.inFlightTarget === latest;
      }
      // 一笔非 keepalive 的前台请求或服务端入账对账仍在途：同快照且二进制帧 <= 48 KiB 时以同 writeId 补发幂等 keepalive 备份；
      // 否则返回 false 触发 beforeunload 提示并让前台结束后立即续传。
      this.needsImmediateFollowUp = true;
      if (this.inFlight && this.pendingExternalCreditCount === 0 && this.inFlightTarget === latest) {
        return this.tryDispatchIdempotentKeepaliveBackup(latest);
      }
      return false;
    }
    void this.flushSave(latest, { keepalive: true });
    return Boolean(this.inFlight && this.inFlightKeepalive && this.inFlightTarget === latest);
  }

  attachLifecycleFlush(
    getLatestSave: () => SaveSlot | null,
    canFlush: () => boolean,
  ): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return () => {};
    }

    const flushNow = (): boolean => {
      if (!canFlush()) return true;
      const latest = getLatestSave();
      if (!this.hasUnackedChanges(latest)) return true;
      return this.flushOnUnload(latest);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };
    const onPageHide = () => {
      this.pageUnloading = true;
      flushNow();
    };
    const onPageShow = () => {
      this.pageUnloading = false;
    };
    const onBeforeUnload = (ev?: BeforeUnloadEvent) => {
      this.pageUnloading = true;
      const carried = flushNow();
      if (!carried && ev) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }
}

export interface DeferredSaveUpdater {
  epoch: number;
  slotIndex: 0 | 1 | 2;
  createdAt: string;
  updater: (prev: SaveSlot) => SaveSlot;
  opts?: { lazy?: boolean };
}

export interface DeferredDrainGuard {
  epoch: number;
  slotIndex: 0 | 1 | 2;
  createdAt?: string;
}

export interface DeferredQueuePartitionResult {
  readyToReplay: DeferredSaveUpdater[];
  retained: DeferredSaveUpdater[];
}

/**
 * Partitions deferred local updaters given current runtime readiness:
 * - Entries from another (epoch, slotIndex, createdAt) are always discarded.
 * - If `sessionLocked` is true, all entries are discarded.
 * - If temporarily paused (e.g. `connectionLost` during a transient WS drop, or an authoritative
 *   action is still in flight), matching entries for the active role are RETAINED so they replay
 *   automatically once connectivity recovers instead of being lost.
 */
export function takeDrainableDeferredUpdaters(
  queued: readonly DeferredSaveUpdater[],
  state: {
    canDrainNow: boolean;
    sessionLocked: boolean;
    epoch: number;
    slotIndex: 0 | 1 | 2;
    createdAt: string;
  },
): DeferredQueuePartitionResult {
  if (state.sessionLocked || queued.length === 0) {
    return { readyToReplay: [], retained: [] };
  }
  const matching = queued.filter(
    (item) =>
      item.epoch === state.epoch &&
      item.slotIndex === state.slotIndex &&
      item.createdAt === state.createdAt,
  );
  if (!state.canDrainNow) {
    return { readyToReplay: [], retained: matching };
  }
  return { readyToReplay: matching, retained: [] };
}

/**
 * Replays local `updateSave` mutations that arrived while an authoritative server action was in flight
 * on top of the adopted authoritative save so neither the server mutation nor local writes are lost.
 * When `guard` is provided, entries from any other character/slot/epoch are strictly discarded so
 * switching roles can never replay Character A's deferred queue onto Character B.
 */
export function drainDeferredSaveUpdaters(
  base: SaveSlot,
  queued: readonly DeferredSaveUpdater[],
  guard?: DeferredDrainGuard,
): { next: SaveSlot; changed: boolean; lazy: boolean; appliedCount: number } {
  let cur = base;
  let changed = false;
  let allLazy = true;
  let appliedCount = 0;
  for (const item of queued) {
    if (guard) {
      if (item.epoch !== guard.epoch || item.slotIndex !== guard.slotIndex) continue;
      if (guard.createdAt && item.createdAt !== guard.createdAt) continue;
    }
    const out = item.updater(cur);
    if (out !== cur) {
      cur = out;
      changed = true;
      appliedCount += 1;
      if (!item.opts?.lazy) {
        allLazy = false;
      }
    }
  }
  return { next: cur, changed, lazy: allLazy, appliedCount };
}
