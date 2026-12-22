import React, { useSyncExternalStore } from 'react';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import './OnboardingV2.css';

const subscribeAudioMute = (onStoreChange: () => void): (() => void) =>
  audio.subscribeMute(() => onStoreChange());

const getAudioMutedSnapshot = (): boolean => audio.isMuted();

export function useAudioMuted(): boolean {
  return useSyncExternalStore(
    subscribeAudioMute,
    getAudioMutedSnapshot,
    getAudioMutedSnapshot,
  );
}

export interface SunnyMuteButtonProps {
  disabled?: boolean;
  className?: string;
  dataTestId?: string;
}

/**
 * Circular brass-rimmed sound medallion shared by all pre-world onboarding,
 * ceremony, and loading stages. Subscribes reactively to the singleton `audio`
 * engine so mute state stays in lockstep with Splash, Overworld HUD, Battle,
 * and localStorage persistence.
 */
export const SunnyMuteButton: React.FC<SunnyMuteButtonProps> = ({
  disabled = false,
  className = '',
  dataTestId = 'v2-ob-mute-toggle',
}) => {
  const muted = useAudioMuted();
  const label = muted ? '开启声音' : '静音';

  return (
    <span className={`v2-ob-mute-wrap${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className={`v2-ob-mute-btn${muted ? ' is-muted' : ''}`}
        aria-label={label}
        aria-pressed={muted}
        data-muted={muted ? 'true' : 'false'}
        data-testid={dataTestId}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          const nextMuted = audio.toggleMute();
          if (!nextMuted) {
            try {
              audio.unlock();
              audio.playSfx('click');
            } catch {
              // Ignore autoplay/audio restrictions
            }
          }
        }}
      >
        <img
          src={assetUrl(
            muted
              ? './assets/v2/overworld/icon_sound_muted.png'
              : './assets/v2/overworld/icon_sound_on.png',
          )}
          alt=""
          className="v2-ob-mute-icon"
          aria-hidden="true"
          draggable={false}
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </button>
      <span className="v2-ob-mute-tip" aria-hidden="true">
        {label}
      </span>
    </span>
  );
};

export default SunnyMuteButton;
