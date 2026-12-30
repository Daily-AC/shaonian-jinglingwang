// Retain only the version observed on entering a character. Background roster
// reads and ordinary saves must never rebind an open page to another trainer.
interface Selection {
  slotIndex: 0 | 1 | 2;
  version: number;
}

let selection: Selection | null = null;
let loadId = 0;

/** The same object lasts from entering a role until the next selection. */
export function currentSlotSelection(): Readonly<Selection> | null {
  return selection;
}

export function clearSlotEffects(): void {
  loadId++;
  selection = null;
}

export async function selectSlotForEffects<T extends Selection>(
  index: Selection['slotIndex'],
  request: Promise<T>,
): Promise<T> {
  clearSlotEffects();
  const id = loadId;
  const response = await request;
  if (id !== loadId || response.slotIndex !== index || !Number.isSafeInteger(response.version) || response.version <= 0) {
    throw new Error('请重新选择训练师。');
  }
  selection = { slotIndex: index, version: response.version };
  return response;
}

export async function withSlotVersion<T>(
  index: Selection['slotIndex'] | undefined,
  send: (headers: Record<string, string>) => Promise<T>,
): Promise<T> {
  const original = selection;
  if (!original || original.slotIndex !== index) throw new Error('请重新选择训练师。');
  const response = await send({ 'X-Slot-Version': String(original.version) });
  if (selection !== original) throw new Error('训练师已切换。');
  return response;
}
