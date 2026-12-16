import React, { useMemo } from 'react';
import type { RewardCelebrationPayload as V1RewardPayload } from '../../engine/rewardParser.ts';
import { RewardCelebrationV2 } from '../../v2/overworld/RewardCelebrationV2.tsx';
import { getV2QualityState } from '../../v2/runtime/qualityManager.ts';
import { adaptRewardPayloadToV2 } from '../V2LiveModals.tsx';

export const V2RewardCelebrationHost: React.FC<{
  reward: V1RewardPayload;
  onClose: () => void;
}> = ({ reward, onClose }) => {
  const adapted = useMemo(() => adaptRewardPayloadToV2(reward), [reward]);
  return (
    <RewardCelebrationV2
      reward={adapted}
      reducedMotion={getV2QualityState().reducedMotionActive}
      variant="sunny"
      primaryLabel={reward.ctaLabel || '开心收下！'}
      onDismiss={onClose}
    />
  );
};
