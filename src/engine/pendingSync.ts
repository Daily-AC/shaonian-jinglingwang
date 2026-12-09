/**
 * 断网时玩到的进度只存在这台电脑的本地存档里。为了刷新、关页面后再进来时不被云端旧档盖掉，
 * 按账号记下：哪个槽位有还没传上去的进度、它基于云端哪个版本。传上去后清掉。
 */

export interface PendingSyncInfo {
  /** 本地进度基于的云端版本；null 表示云端还没有这个角色（建角没传上去） */
  base: number | null;
}

export interface PendingSyncStore {
  mark(slot: 0 | 1 | 2, base: number | null): void;
  clear(slot: 0 | 1 | 2): void;
}

type PendingMap = Partial<Record<'0' | '1' | '2', PendingSyncInfo>>;

const KEY_PREFIX = 'snjlw_pending_sync:u_';
const keyFor = (userId: number) => `${KEY_PREFIX}${userId}`;

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readPendingSync(userId: number): PendingMap {
  const ls = getStorage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(keyFor(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as PendingMap) : {};
  } catch {
    return {};
  }
}

function writePendingSync(userId: number, map: PendingMap): void {
  const ls = getStorage();
  if (!ls) return;
  try {
    if (Object.keys(map).length === 0) ls.removeItem(keyFor(userId));
    else ls.setItem(keyFor(userId), JSON.stringify(map));
  } catch {
    // 存不下就算了：最坏退回到以前的行为（选角用云端）
  }
}

/** 登出或清理账号本地缓存时，一并清掉对应的待传标记，避免残留幽灵冲突 */
export function clearPendingSync(userId?: number | null): void {
  const ls = getStorage();
  if (!ls) return;
  try {
    if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0) {
      ls.removeItem(keyFor(userId));
      return;
    }
    const toRemove: string[] = [];
    for (let i = 0; i < ls.length; i += 1) {
      const k = ls.key(i);
      if (k && k.startsWith(KEY_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) ls.removeItem(k);
  } catch {
    // ignore storage error
  }
}

export function createPendingSyncStore(userId: number): PendingSyncStore {
  return {
    mark(slot, base) {
      const map = readPendingSync(userId);
      const key = String(slot) as '0' | '1' | '2';
      if (map[key]?.base === base) return;
      map[key] = { base };
      writePendingSync(userId, map);
    },
    clear(slot) {
      const map = readPendingSync(userId);
      const key = String(slot) as '0' | '1' | '2';
      if (!(key in map)) return;
      delete map[key];
      writePendingSync(userId, map);
    },
  };
}

/**
 * 选角时用哪份：
 * - 没有待传记录，或本地没有存档 → 云端；
 * - 云端还是本地进度当初基于的版本 → 本地（并补传）；
 * - 云端在别处变过 → 两份都有新东西，交给玩家选。
 */
export function decideSlotLoad(args: {
  cloudVersion: number;
  pending: PendingSyncInfo | undefined;
  hasLocal: boolean;
}): 'cloud' | 'local' | 'conflict' {
  if (!args.pending || !args.hasLocal) return 'cloud';
  return args.pending.base === args.cloudVersion ? 'local' : 'conflict';
}
