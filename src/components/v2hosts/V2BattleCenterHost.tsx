import React, { useMemo } from 'react';
import type { SaveSlot } from '../../data/types.ts';
import type {
  BattleCenterLaunchPayload as V1BattleCenterLaunchPayload,
  BattleCenterMode,
} from '../../data/uiTypes.ts';
import type { QuotaController } from '../V3DailyModals.tsx';
import {
  BrawlArenaV2,
  DreamTowerV2,
  IllusionSpaceV2,
  KingBattleV2,
  TianjiRaceV2,
  type BattleCenterLaunchPayload as V2BattleCenterLaunchPayload,
} from '../../v2/arena/BattleCenterV2.tsx';
import { adaptBattleCenterLaunchToV1, asV2Save, wrapV2Updater } from '../V2LiveModals.tsx';

export const V2BattleCenterHost: React.FC<{
  save: SaveSlot;
  initialMode?: BattleCenterMode;
  quota?: QuotaController;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onLaunchMatch: (payload: V1BattleCenterLaunchPayload) => boolean;
  onRequireHeal: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}> = ({
  save,
  initialMode = 'tianji',
  quota,
  onUpdateSave,
  onLaunchMatch,
  onRequireHeal,
  onToast,
  onClose,
}) => {
  const v2Save = asV2Save(save);
  const v2Update = useMemo(() => wrapV2Updater(onUpdateSave), [onUpdateSave]);

  const handleLaunchBattle = (v2Payload: V2BattleCenterLaunchPayload) => {
    const v1Payload = adaptBattleCenterLaunchToV1(v2Payload);
    onLaunchMatch(v1Payload);
  };

  const commonProps = {
    save: v2Save,
    quota,
    onUpdateSave: v2Update,
    onLaunchBattle: handleLaunchBattle,
    onRequireHeal,
    onClose,
    onToast,
  };

  switch (initialMode) {
    case 'brawl':
      return <BrawlArenaV2 {...commonProps} />;
    case 'illusion':
      return <IllusionSpaceV2 {...commonProps} />;
    case 'tower':
      return <DreamTowerV2 {...commonProps} />;
    case 'king':
      return <KingBattleV2 {...commonProps} />;
    case 'tianji':
    default:
      return <TianjiRaceV2 {...commonProps} />;
  }
};
