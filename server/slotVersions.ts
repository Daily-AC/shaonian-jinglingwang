import type { DatabaseSync } from 'node:sqlite';

export const RETIRED_SLOT_MESSAGE = '这个角色已被删除或替换，请重新选择训练师。';

// Read inside the same transaction as the update. A missing watermark means
// the slot has not been deleted since this guard was introduced.
export function retiredSlotVersion(db: DatabaseSync, userId: number, slotIndex: number): number {
  const row = db
    .prepare('SELECT last_version FROM retired_save_slots WHERE user_id = ? AND slot_index = ?')
    .get(userId, slotIndex) as { last_version: number } | undefined;
  return row?.last_version ?? 0;
}
