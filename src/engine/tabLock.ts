/**
 * 同浏览器多标签页单活锁（New-Kicks-Old）：
 * - 使用 BroadcastChannel('snjlw_active_tab_v1') 实时广播接管信号；
 * - 兼容不支持或禁用 BroadcastChannel 的环境，自动回退 window 'storage' 事件
 *   （localStorage key: 'snjlw_active_tab_claim_v1'）；
 * - 当同一账号（相同 ownerKey）在更新的标签页进入游戏或选中槽位时，旧标签页立即收到
 *   onSuperseded() 回调一次并冻结保存，新标签页无感接管，防止双页互相覆盖存档。
 */

export const TAB_LOCK_CHANNEL_NAME = 'snjlw_active_tab_v1';
export const TAB_LOCK_STORAGE_KEY = 'snjlw_active_tab_claim_v1';

export interface TabLockMessage {
  type: 'claim';
  tabId: string;
  ownerKey: string;
  ts: number;
  seq: number;
}

export interface CreateTabLockOptions {
  onSuperseded: () => void;
}

export interface TabLockController {
  claim(ownerKey: string): void;
  release(): void;
  dispose(): void;
}

function generateTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function parseTabLockMessage(raw: unknown): TabLockMessage | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (rec.type !== 'claim') return null;
  if (typeof rec.tabId !== 'string' || !rec.tabId) return null;
  if (typeof rec.ownerKey !== 'string' || !rec.ownerKey) return null;
  if (typeof rec.ts !== 'number' || !Number.isFinite(rec.ts)) return null;
  const seq = typeof rec.seq === 'number' && Number.isFinite(rec.seq) ? rec.seq : 0;
  return {
    type: 'claim',
    tabId: rec.tabId,
    ownerKey: rec.ownerKey,
    ts: rec.ts,
    seq,
  };
}

export function createTabLock(options: CreateTabLockOptions): TabLockController {
  const myTabId = generateTabId();
  let activeOwnerKey: string | null = null;
  let claimedAt = 0;
  let superseded = false;
  let disposed = false;
  let seq = 0;

  let channel: BroadcastChannel | null = null;

  const handleIncoming = (raw: unknown): void => {
    if (disposed || superseded || activeOwnerKey === null) return;
    const msg = parseTabLockMessage(raw);
    if (!msg) return;
    if (msg.tabId === myTabId) return;
    if (msg.ownerKey !== activeOwnerKey) return;
    // Ignore stale delayed messages strictly older than our latest claim
    if (msg.ts < claimedAt) return;

    superseded = true;
    activeOwnerKey = null;
    claimedAt = 0;
    try {
      options.onSuperseded();
    } catch {
      // Isolate callback errors
    }
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(TAB_LOCK_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        handleIncoming(event.data);
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (event: StorageEvent): void => {
    if (event.key !== TAB_LOCK_STORAGE_KEY || !event.newValue) return;
    handleIncoming(event.newValue);
  };

  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) {
    try {
      window.addEventListener('storage', onStorage);
    } catch {
      // Ignore restricted environments
    }
  }

  return {
    claim(ownerKey: string): void {
      if (disposed) return;
      const normalized = ownerKey.trim();
      if (!normalized) return;

      const now = Date.now();
      activeOwnerKey = normalized;
      claimedAt = now;
      superseded = false;
      seq += 1;

      const msg: TabLockMessage = {
        type: 'claim',
        tabId: myTabId,
        ownerKey: normalized,
        ts: now,
        seq,
      };

      if (channel) {
        try {
          channel.postMessage(msg);
        } catch {
          // Channel may have closed; storage fallback below still notifies peers
        }
      }

      if (typeof window !== 'undefined') {
        try {
          window.localStorage?.setItem(TAB_LOCK_STORAGE_KEY, JSON.stringify(msg));
        } catch {
          // Ignore quota / privacy-mode localStorage errors
        }
      }
    },

    release(): void {
      activeOwnerKey = null;
      claimedAt = 0;
      superseded = false;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      activeOwnerKey = null;
      claimedAt = 0;
      superseded = false;
      if (channel) {
        try {
          channel.onmessage = null;
          channel.close();
        } catch {
          // Ignore close errors
        }
        channel = null;
      }
      if (hasWindow) {
        try {
          window.removeEventListener('storage', onStorage);
        } catch {
          // Ignore cleanup errors
        }
      }
    },
  };
}
