import type { AuthUser, SaveSlotSummary } from '../../shared/protocol.ts';
import type { SaveSlot } from '../data/types.ts';

export const FREE_PLAY_SITE_HOST = 'snjlw.z10.dev';
export const FREE_PLAY_BADGE_PREFIX = '免费公益项目 · ';
export const FREE_PLAY_BADGE_SUFFIX = ' · 付费购买即为被骗';
export const FREE_PLAY_BADGE_TEXT = `${FREE_PLAY_BADGE_PREFIX}${FREE_PLAY_SITE_HOST}${FREE_PLAY_BADGE_SUFFIX}`;

export const ANTI_SCALP_ACK_KEY_PREFIX = 'snjlw_anti_scalp_ack_v1';

export const ANTI_SCALP_MODAL_COPY = {
  title: '免费游玩提醒',
  lead: '《少年精灵王》是粉丝免费公益项目，唯一官网为 snjlw.z10.dev。',
  detail: '本站从未授权闲鱼、淘宝、拼多多等任何平台收费代售、卖链接或卖账号。',
  refundTip: '如果你是花钱买来的，请立即在原平台申请退款并举报商家。',
  confirmLabel: '我知道了（不再提示）',
} as const;

const memoryAckedKeys = new Set<string>();

function resolveBrowserStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Privacy mode or environments without localStorage fall back to memoryAckedKeys.
  }
  return null;
}

export function getAntiScalpAckStorageKey(userId: number): string {
  return `${ANTI_SCALP_ACK_KEY_PREFIX}:u_${userId}`;
}

export function hasAckedAntiScalpNotice(
  userId: number | null | undefined,
  storage?: Storage | null,
): boolean {
  if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) {
    return false;
  }
  const key = getAntiScalpAckStorageKey(userId);
  if (memoryAckedKeys.has(key)) return true;
  const ls = resolveBrowserStorage(storage);
  if (!ls) return false;
  try {
    return ls.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function markAntiScalpNoticeAcked(
  userId: number | null | undefined,
  storage?: Storage | null,
): void {
  if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) {
    return;
  }
  const key = getAntiScalpAckStorageKey(userId);
  memoryAckedKeys.add(key);
  const ls = resolveBrowserStorage(storage);
  if (!ls) return;
  try {
    ls.setItem(key, '1');
  } catch {
    // Storage quota or restricted privacy mode; memoryAckedKeys still prevents re-showing this session.
  }
}

export function resetAntiScalpMemoryCacheForTests(): void {
  memoryAckedKeys.clear();
}

/**
 * Server-authoritative veteran check: any occupied character slot on the account
 * means this player has existing progress and must be exempted from the first-login card.
 */
export function hasAnyExistingCloudSlot(
  slots: readonly (SaveSlotSummary | null | undefined)[] | null | undefined,
): boolean {
  if (!Array.isArray(slots)) return false;
  return slots.some((slot) => Boolean(slot));
}

/**
 * Full-save veteran / progress check used as an additional safeguard when a SaveSlot is loaded.
 */
export function hasExistingSaveProgress(save: SaveSlot | null | undefined): boolean {
  if (!save) return false;
  if (save.isDemoMemory) return true;
  if (Array.isArray(save.party) && save.party.length > 1) return true;
  if (Array.isArray(save.storage) && save.storage.length > 0) return true;
  if (Array.isArray(save.caughtSpecies) && save.caughtSpecies.length > 1) return true;
  if (Array.isArray(save.badges) && save.badges.length > 0) return true;
  if (typeof save.questIndex === 'number' && save.questIndex > 0) return true;
  if (Array.isArray(save.completedQuests) && save.completedQuests.length > 0) return true;
  if ((save.stats?.battlesWon ?? 0) > 0 || (save.stats?.wildCaught ?? 0) > 0) return true;
  if ((save.playSeconds ?? 0) > 0) return true;
  if (typeof save.mapId === 'string' && save.mapId !== 'home') return true;
  const flags = save.flags;
  if (flags) {
    if (typeof flags.tutorialStep === 'number' && flags.tutorialStep > 0) return true;
    if (flags.xiaowuWarmupDone || flags.captureTutorialDone || flags.antiScalpNoticeAck) return true;
  }
  return false;
}

export interface AntiScalpTriggerInput {
  authUser: Pick<AuthUser, 'id'> | null | undefined;
  serverSlots: readonly (SaveSlotSummary | null | undefined)[] | null | undefined;
  activeSave?: SaveSlot | null;
  reviewSandboxActive?: boolean;
  storage?: Storage | null;
}

/**
 * Determine whether the one-time first-login anti-scalp card should be shown.
 *
 * Strictly limited to brand-new accounts with zero existing cloud slots,
 * no existing save progress, outside review sandboxes, and not yet acknowledged.
 */
export function shouldShowFirstLoginAntiScalpNotice({
  authUser,
  serverSlots,
  activeSave = null,
  reviewSandboxActive = false,
  storage,
}: AntiScalpTriggerInput): boolean {
  if (reviewSandboxActive) return false;
  if (!authUser || !Number.isInteger(authUser.id) || authUser.id <= 0) return false;
  if (hasAnyExistingCloudSlot(serverSlots)) return false;
  if (hasExistingSaveProgress(activeSave)) return false;
  if (hasAckedAntiScalpNotice(authUser.id, storage)) return false;
  return true;
}
