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

export class RetiredSlotError extends Error {
  constructor() {
    super(RETIRED_SLOT_MESSAGE);
  }
}

// Check inside the mutation transaction, before consuming a timer, a mail, or
// a daily visit. Autosaves raise the version without changing the character.
export function assertSlotEffect(
  db: DatabaseSync,
  userId: number,
  slotIndex: number | undefined,
  selectedVersion: number | undefined,
): void {
  if (slotIndex === undefined) {
    // Legacy mail and visit calls used the latest save. After a deletion, a
    // missing slot could redirect rewards to a different character.
    if (selectedVersion !== undefined ||
        db.prepare('SELECT 1 FROM retired_save_slots WHERE user_id = ? LIMIT 1').get(userId)) {
      throw new RetiredSlotError();
    }
    return;
  }
  const current = db.prepare('SELECT version FROM saves WHERE user_id = ? AND slot_index = ?')
    .get(userId, slotIndex) as { version: number } | undefined;
  const retired = retiredSlotVersion(db, userId, slotIndex);
  if (!current || (selectedVersion === undefined
    ? retired > 0
    : !Number.isSafeInteger(selectedVersion) || selectedVersion <= retired || selectedVersion > current.version)) {
    throw new RetiredSlotError();
  }
}
