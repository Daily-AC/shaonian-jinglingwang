import type { SaveSlotSummary } from '../../shared/protocol.ts';
import { getPageAccountEpoch } from '../engine/pageAccount.ts';
import { lazyComponent } from '../utils/lazyComponent.tsx';

export function lazyEntry<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => React.ComponentType<P>,
  label: string,
) {
  const withV2Base = () => Promise.all([import('./V2LiveModals.tsx'), load()]).then(([, mod]) => mod);
  return lazyComponent(withV2Base, pick, { prefetchMode: 'ondemand', label });
}

// App mounts the two entry screens separately and passes only the channel to the latter.
// Carry just the portrait across that transition. Never retain a save, delete tag or draft.
let portrait: { epoch: number; trainerName: string; playerGender?: 'boy' | 'girl' } | undefined;

export function rememberPortrait(slot?: SaveSlotSummary) {
  portrait = slot && {
    epoch: getPageAccountEpoch(),
    trainerName: slot.playerName,
    playerGender: slot.gender === 'F' ? 'girl' : slot.gender === 'M' ? 'boy' : undefined,
  };
}

export function readPortrait() {
  return portrait?.epoch === getPageAccountEpoch() ? portrait : undefined;
}
