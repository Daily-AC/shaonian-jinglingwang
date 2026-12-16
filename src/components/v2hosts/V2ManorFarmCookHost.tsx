import React, { useMemo, useState } from 'react';
import type { SaveSlot } from '../../data/types.ts';
import type { QuotaController } from '../V3DailyModals.tsx';
import { ManorCookV2, ManorFarmV2 } from '../../v2/manor/ManorFarmCookV2.tsx';
import { asV2Save, wrapV2Updater } from '../V2LiveModals.tsx';

export const V2ManorFarmCookHost: React.FC<{
  save: SaveSlot;
  initialTab?: 'farm' | 'cook';
  isAuthenticated: boolean;
  quota?: QuotaController;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}> = ({
  save,
  initialTab = 'farm',
  isAuthenticated,
  quota,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const [tab, setTab] = useState<'farm' | 'cook'>(initialTab);
  const v2Save = asV2Save(save);
  const v2Update = useMemo(() => wrapV2Updater(onUpdateSave), [onUpdateSave]);

  if (tab === 'cook') {
    return (
      <ManorCookV2
        save={v2Save}
        quota={quota}
        isAuthenticated={isAuthenticated}
        onSwitchTab={setTab}
        onUpdateSave={v2Update}
        onToast={onToast}
        onClose={onClose}
      />
    );
  }

  return (
    <ManorFarmV2
      save={v2Save}
      quota={quota}
      isAuthenticated={isAuthenticated}
      onSwitchTab={setTab}
      onUpdateSave={v2Update}
      onToast={onToast}
      onClose={onClose}
    />
  );
};
