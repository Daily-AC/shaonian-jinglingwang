/**
 * Shared V2 2.3 Sunlit Grand Trainer Hall Shell & Configurable 3-Slice SculptedInput.
 *
 * All chrome derives from verified RGBA PNG slices (`hall_title_crest.png`,
 * `input_cap_l/mid/cap_r.png`) layered over `login_hall_bg.4958899b.jpg` and
 * `mountOnboardingHallPixi`, with zero generic CSS rectangle boxes.
 */

import React, { useEffect, useRef, useState } from 'react';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import {
  mountOnboardingHallPixi,
  type OnboardingHallPixiController,
} from './onboardingHallPixi.ts';
import './OnboardingV2.css';

export const HALL_BG_PATH = './assets/v2/onboarding/onboarding_stage_bg.jpg';

export interface OnboardingHallShellProps {
  screenId: 'login' | 'register' | 'char_select' | 'server_select';
  heading: string;
  spotlightSlot?: 0 | 1 | 2 | null;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
  hallControllerRef?: React.MutableRefObject<OnboardingHallPixiController | null>;
  children: React.ReactNode;
}

export const OnboardingHallShell: React.FC<OnboardingHallShellProps> = ({
  screenId,
  heading,
  spotlightSlot = null,
  leftAction,
  rightAction,
  onStageReady,
  hallControllerRef,
  children,
}) => {
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const localCtrlRef = useRef<OnboardingHallPixiController | null>(null);
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    void mountOnboardingHallPixi({
      host,
      quality: getV2QualityState(),
      spotlightSlot,
      onBackendReady: (backend) => onStageReady?.({ backend }),
    }).then((ctrl) => {
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      localCtrlRef.current = ctrl;
      if (hallControllerRef) hallControllerRef.current = ctrl;
    });

    return () => {
      cancelled = true;
      localCtrlRef.current?.destroy();
      localCtrlRef.current = null;
      if (hallControllerRef) hallControllerRef.current = null;
    };
    // Mount once per hall shell lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localCtrlRef.current?.setQuality(quality);
  }, [quality]);

  useEffect(() => {
    localCtrlRef.current?.setSpotlightSlot(spotlightSlot);
  }, [spotlightSlot]);

  return (
    <div
      className={`v2-ob-root v2-ob-root--${screenId}${quality.reducedMotionActive ? ' v2-ob-reduced' : ''}`}
      data-v2-screen={screenId}
      role="region"
      aria-label={heading}
    >
      <img
        src={assetUrl(HALL_BG_PATH)}
        alt=""
        className="v2-ob-bg"
        aria-hidden="true"
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />
      <div className="v2-ob-vignette" aria-hidden="true" />
      <div ref={pixiHostRef} className="v2-ob-pixi-host" aria-hidden="true" />

      <header className="v2-ob-header">
        <div className="v2-ob-header-side v2-ob-header-side--left">{leftAction}</div>
        <div className="v2-ob-crest">
          <img
            src={assetUrl('./assets/v2/onboarding/hall_title_crest.png')}
            alt=""
            className="v2-ob-crest-bg"
            aria-hidden="true"
          />
          <h1 className="v2-ob-crest-title">{heading}</h1>
        </div>
        <div className="v2-ob-header-side v2-ob-header-side--right">{rightAction}</div>
      </header>

      <div className="v2-ob-stage-body">{children}</div>
    </div>
  );
};

export interface SculptedInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'password';
  placeholder?: string;
  autoComplete?: string;
  maxLength?: number;
  disabled?: boolean;
  error?: boolean;
  helperText?: string;
  trailingAction?: React.ReactNode;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  dataTestId?: string;
}

/**
 * True 3-Slice hand-painted mahogany-and-gold recessed input capsule
 * (`input_cap_l.png` + `input_mid.png` + `input_cap_r.png`).
 * Preserves sharp chamfered rivets at any width with big >= 20px typography.
 */
export const SculptedInput: React.FC<SculptedInputProps> = ({
  id,
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  autoComplete,
  maxLength,
  disabled = false,
  error = false,
  helperText,
  trailingAction,
  inputRef,
  dataTestId,
}) => {
  const [focused, setFocused] = useState(false);

  return (
    <div className="v2-ob-field">
      <div className="v2-ob-field-head">
        <label htmlFor={id} className="v2-ob-field-label">
          {label}
        </label>
        {helperText && <span className="v2-ob-field-helper">{helperText}</span>}
      </div>
      <div
        className={`v2-ob-input-shell${focused ? ' is-focused' : ''}${error ? ' is-error' : ''}${disabled ? ' is-disabled' : ''}`}
      >
        <div className="v2-ob-input-art" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/onboarding/input_cap_l.png')}
            alt=""
            className="v2-ob-input-cap"
          />
          <img
            src={assetUrl('./assets/v2/onboarding/input_mid.png')}
            alt=""
            className="v2-ob-input-mid"
          />
          <img
            src={assetUrl('./assets/v2/onboarding/input_cap_r.png')}
            alt=""
            className="v2-ob-input-cap"
          />
        </div>
        <input
          ref={inputRef}
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          maxLength={maxLength}
          disabled={disabled}
          className={`v2-ob-input-control${trailingAction ? ' has-trailing' : ''}`}
          data-testid={dataTestId}
        />
        {trailingAction && <div className="v2-ob-input-trailing">{trailingAction}</div>}
      </div>
    </div>
  );
};
