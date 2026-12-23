import React, { useCallback, useMemo, useState } from 'react';
import type { CostumeBonus, Stats } from '../../data/types.ts';
import { MegaEvoCinema } from '../EntryScreens.tsx';
import { MegaEvoV2 } from '../../v2/postbattle/MegaEvoV2.tsx';
import { V2RenderErrorBoundary } from '../V2LiveModals.tsx';

export interface V2MegaEvoHostProps {
  fromSpeciesId: string;
  toSpeciesId: string;
  spriteName: string;
  isShiny: boolean;
  level?: number;
  statDelta: Stats;
  costumeBonus?: CostumeBonus;
  muted: boolean;
  onClose: () => void;
}

export const V2MegaEvoHost: React.FC<V2MegaEvoHostProps> = ({
  fromSpeciesId,
  toSpeciesId,
  spriteName,
  isShiny,
  level,
  statDelta,
  costumeBonus,
  muted,
  onClose,
}) => {
  const [fallbackClassic, setFallbackClassic] = useState(false);
  const handleFallbackClassic = useCallback(() => setFallbackClassic(true), []);
  const liveData = useMemo(
    () => ({
      fromSpeciesId,
      toSpeciesId,
      spriteName,
      isShiny,
      level,
      statDelta: {
        hp: statDelta.hp,
        atk: statDelta.atk,
        def: statDelta.def,
        spatk: statDelta.spatk,
        spdef: statDelta.spdef,
        spd: statDelta.spd,
      },
    }),
    [
      fromSpeciesId,
      toSpeciesId,
      spriteName,
      isShiny,
      level,
      statDelta.hp,
      statDelta.atk,
      statDelta.def,
      statDelta.spatk,
      statDelta.spdef,
      statDelta.spd,
    ],
  );

  const classicNode = (
    <MegaEvoCinema
      fromSpeciesId={fromSpeciesId}
      toSpeciesId={toSpeciesId}
      spriteName={spriteName}
      isShiny={isShiny}
      statDelta={statDelta}
      muted={muted}
      onClose={onClose}
    />
  );

  if (fallbackClassic) return classicNode;

  return (
    <V2RenderErrorBoundary fallback={classicNode}>
      <div
        style={{ position: 'absolute', inset: 0, zIndex: 78 }}
        data-v2-overlay-host="mega_evo"
      >
        <MegaEvoV2
          liveData={liveData}
          costumeBonus={costumeBonus}
          onExit={onClose}
          onFallbackClassic={handleFallbackClassic}
        />
      </div>
    </V2RenderErrorBoundary>
  );
};
