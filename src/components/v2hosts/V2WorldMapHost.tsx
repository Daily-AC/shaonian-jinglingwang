import React, { Suspense, useCallback, useState } from 'react';
import type { MapId } from '../../data/types.ts';
import { WorldMapV2 } from '../../v2/screens/WorldMapV2.tsx';
import { V2RenderErrorBoundary } from '../V2LiveModals.tsx';

const LazyWorldMapModalFallback = React.lazy(() => import('../WorldMapModal.tsx'));

export interface V2WorldMapHostProps {
  currentMapId: MapId;
  now?: number;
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
  earnedBadges,
  activeQuestMapId,
  serverName,
  playerGender,
  onTravel,
  onClose,
}) => {
  const [fallbackClassic, setFallbackClassic] = useState(false);
  const handleFallbackClassic = useCallback(() => setFallbackClassic(true), []);

  const classicNode = (
    <Suspense fallback={null}>
      <LazyWorldMapModalFallback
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
      <WorldMapV2 now={now}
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
