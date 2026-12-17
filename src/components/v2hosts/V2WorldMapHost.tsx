import React, { Suspense, useCallback, useState } from 'react';
import { isIsland } from '../../data/exp1World.ts';
import type { IslandId } from '../../data/exp1Assets.ts';
import type { MapId } from '../../data/types.ts';
import { WorldMapV2 } from '../../v2/screens/WorldMapV2.tsx';
import { V2RenderErrorBoundary } from '../V2LiveModals.tsx';

const LazyWorldMapModalFallback = React.lazy(() => import('../WorldMapModal.tsx'));

export interface V2WorldMapHostProps {
  currentMapId: MapId;
  now?: number;
  initialTour?: boolean;
  rememberTour: (tour: boolean) => void;
  preview?: IslandId;
  earnedBadges: readonly string[];
  activeQuestMapId: MapId | null;
  serverName: string;
  playerGender: 'M' | 'F';
  onTravel: (mapId: MapId) => void;
  onClose: () => void;
}

export const V2WorldMapHost: React.FC<V2WorldMapHostProps> = ({
  currentMapId,
  now,
  preview,
  initialTour,
  rememberTour,
  earnedBadges,
  activeQuestMapId,
  serverName,
  playerGender,
  onTravel,
  onClose,
}) => {
  const [tour, setTour] = useState(preview !== undefined || (initialTour ?? isIsland(currentMapId)));
  const [initialPin, setInitialPin] = useState(preview);
  const page = {
    tour,
    preview: initialPin,
    changePage(next: boolean) {
      setInitialPin(undefined);
      setTour(next);
      rememberTour(next);
    },
  };
  const [fallbackClassic, setFallbackClassic] = useState(false);
  const handleFallbackClassic = useCallback(() => setFallbackClassic(true), []);

  const classicNode = (
    <Suspense fallback={null}>
      <LazyWorldMapModalFallback
        {...page}
        now={now}
        currentMapId={currentMapId}
        earnedBadges={[...earnedBadges]}
        activeQuestMapId={activeQuestMapId}
        serverName={serverName}
        playerGender={playerGender}
        onTravel={onTravel}
        onClose={onClose}
      />
    </Suspense>
  );

  if (fallbackClassic) return classicNode;

  return (
    <V2RenderErrorBoundary fallback={classicNode}>
      <WorldMapV2
        {...page}
        now={now}
        currentMapId={currentMapId}
        serverLabel={serverName}
        ownedBadges={earnedBadges}
        activeQuestTargetMapId={activeQuestMapId}
        playerGender={playerGender === 'F' ? 'girl' : 'boy'}
        onTravel={onTravel}
        onClose={onClose}
        onFallbackClassic={handleFallbackClassic}
      />
    </V2RenderErrorBoundary>
  );
};
