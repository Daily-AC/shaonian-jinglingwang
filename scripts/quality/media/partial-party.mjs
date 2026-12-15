// An intentionally small example save exercises the review screen's fallback
// when the sample party has not yet gained its second member.
import { createDemoMemorySave as demo } from '../../../src/engine/save.ts';

export function createDemoMemorySave(slotIndex) {
  const slot = demo(slotIndex);
  slot.party = slot.party.slice(0, 1);
  if (slotIndex === 0) slot.party[0].level = 7;
  return slot;
}
