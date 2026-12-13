import type { SaveSlot } from '../data/types.ts';
import type { BlessFriendHomeResponse } from '../../shared/protocol.ts';
import { readSlotForCredit, type ClaimServerMailResponse, type ClaimServerMailUpdatedSlot } from './api.ts';
import type { SaveSyncManager } from './saveSync.ts';

export interface SlotCredit {
  pearls: number;
  stamps: number;
}

export async function creditReceipt(reply: ClaimServerMailResponse | BlessFriendHomeResponse, base: SaveSlot) {
  const first = 'newlyClaimed' in reply ? reply.newlyClaimed : reply.newlyBlessed;
  if (first) {
    const award = 'granted' in reply ? reply.granted : { pearls: reply.rewardPearls, stamps: 0 };
    return { receipt: reply.updatedSlot, award };
  }

  // An earlier claim may have succeeded even though its response was lost.
  // Reconcile only an isolated credit, never unrelated or negative changes.
  const { save, slotIndex, version } = await readSlotForCredit(base.slotIndex);
  const receipt = { slotIndex, version, pearls: save.pearls, stamps: save.stamps };
  const award = { pearls: save.pearls - base.pearls, stamps: save.stamps - base.stamps };
  const restored = { ...save, pearls: base.pearls, stamps: base.stamps, updatedAt: base.updatedAt };
  const safe = award.pearls >= 0 && award.stamps >= 0 && JSON.stringify(restored) === JSON.stringify(base);
  return { receipt, award: safe ? award : null };
}

// The server total excludes changes made locally while the receipt was in
// flight. Apply the confirmed award once, without replacing either balance.
export function mergeSlotCredit(
  sync: SaveSyncManager,
  current: SaveSlot,
  receipt: ClaimServerMailUpdatedSlot,
  award: SlotCredit,
): SaveSlot | null {
  const { slotIndex, version } = receipt;
  const known = sync.getSnapshot().versions[slotIndex];
  if (current.slotIndex !== slotIndex || known === undefined || version !== known + 1) return null;
  const next = {
    ...current,
    pearls: current.pearls + award.pearls,
    stamps: current.stamps + award.stamps,
    updatedAt: new Date().toISOString(),
  };
  return sync.adoptServerVersion(slotIndex, version, next) ? next : null;
}
