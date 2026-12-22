/**
 * Shared V2 2.3 Open-Air Sunny Sky-Plaza Shell & Non-Rectangular Anime Controls.
 *
 * Replaces dark rectangular cages & repeated beveled button boxes with:
 *   - Full-bleed Studio-Ghibli × 2013 sunny sky-island courtyard (`sunny_plaza_bg.jpg`)
 *   - Floating anime-comic display title directly in the bright sky (zero boxed plaque)
 *   - Circular sky-cream back-arrow medallion (`sunny_back_circle.png`)
 *   - Glossy emerald double-chevron launch badge (`sunny_quick_chevrons.png`)
 *   - Big circular golden-sun primary action orb (`sunny_orb_cta.png`)
 *   - Airy cream-ivory 3-Slice rounded pill inputs (`sunny_pill_l/m/r.png`)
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
import { attachEntryEffects } from './entryEffects.ts';
import { FreePlayCornerBadge } from '../kit/AntiScalpNotice.tsx';
import { SunnyMuteButton, useAudioMuted } from './SunnyMuteButton.tsx';
import './OnboardingV2.css';

export { SunnyMuteButton, useAudioMuted };

export const HALL_BG_PATH = './assets/v2/onboarding/sunny_plaza_bg.jpg';

export interface OnboardingHallShellProps {
  screenId: 'login' | 'register' | 'char_select' | 'server_select' | 'trainer_register';
  heading: string;
  /** Hide the top-center floating title when the screen renders its own hero logo + arched card crest */
  hideCenterHeading?: boolean;
  spotlightSlot?: 0 | 1 | 2 | null;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  /** Viewport-level modal overlay mounted ABOVE the top header & stage body so scrims dim everything cleanly */
  overlay?: React.ReactNode;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
  hallControllerRef?: React.MutableRefObject<OnboardingHallPixiController | null>;
  children: React.ReactNode;
}

export const OnboardingHallShell: React.FC<OnboardingHallShellProps> = ({
  screenId,
  heading,
  hideCenterHeading = false,
  spotlightSlot = null,
  leftAction,
  rightAction,
  overlay,
  onStageReady,
  hallControllerRef,
  children,
}) => {
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const latestSlot = useRef(spotlightSlot);
  latestSlot.current = spotlightSlot;
  const localCtrlRef = useRef<OnboardingHallPixiController | null>(null);
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    return attachEntryEffects(host, mountOnboardingHallPixi({
      host, quality: getV2QualityState(), spotlightSlot,
    }), (ctrl) => {
      localCtrlRef.current = ctrl;
      if (hallControllerRef) hallControllerRef.current = ctrl;
      if (latestSlot.current !== spotlightSlot) ctrl?.setSpotlightSlot(latestSlot.current);
    }, onStageReady);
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
      onErrorCapture={(e) => {
        if (e.target instanceof HTMLImageElement) applyLocalAssetFallback(e.target);
      }}
      role="region"
      aria-label={heading}
    >
      <img
        src={assetUrl(HALL_BG_PATH)}
        alt=""
        className="v2-ob-bg"
        aria-hidden="true"
      />
      <div className="v2-ob-sky-veil" aria-hidden="true" />
      <div ref={pixiHostRef} className="v2-ob-pixi-host" aria-hidden="true" />

      <header className={`v2-ob-header${hideCenterHeading ? ' v2-ob-header--compact' : ''}`}>
        <div className="v2-ob-header-side v2-ob-header-side--left">{leftAction}</div>
        {hideCenterHeading ? (
          <div className="v2-ob-header-spacer" aria-hidden="true" />
        ) : (
          <div className="v2-ob-sky-heading-wrap">
            <span className="v2-ob-sky-star" aria-hidden="true">✦</span>
            <h1 className="v2-ob-sky-title">{heading}</h1>
            <span className="v2-ob-sky-star" aria-hidden="true">✦</span>
          </div>
        )}
        <div className="v2-ob-header-side v2-ob-header-side--right">
          {rightAction}
          <SunnyMuteButton />
        </div>
      </header>

      <div className="v2-ob-stage-body">{children}</div>
      <FreePlayCornerBadge
        placement={hideCenterHeading && screenId !== 'trainer_register' ? 'hall-top' : 'hall-bottom'}
        testId={`free-play-badge-${screenId}`}
      />
      {overlay}
    </div>
  );
};

/**
 * Distortion-free 3-band vertical winged sanctuary card (`sunny_auth_card_{top,mid,bot}.png`).
 * Preserves exact 1:1 native aspect ratio on the top diamond/wings cap and bottom filigree foot
 * while seamlessly stretching the straight middle gold/cream rails to any card height.
 */
export const SunnyAuthCardFrame: React.FC = () => (
  <div className="v2-ob-sanctuary-3band" aria-hidden="true">
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_auth_card_top.png')}
      alt=""
      className="v2-ob-sanctuary-band-cap"
    />
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_auth_card_mid.png')}
      alt=""
      className="v2-ob-sanctuary-band-mid"
    />
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_auth_card_bot.png')}
      alt=""
      className="v2-ob-sanctuary-band-cap"
    />
  </div>
);

export interface SunnyBackButtonProps {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  dataTestId?: string;
}

/** Circular sky-cream back-arrow medallion + floating outlined label (zero rectangular box). */
export const SunnyBackButton: React.FC<SunnyBackButtonProps> = ({
  label,
  disabled,
  onClick,
  dataTestId,
}) => (
  <button
    disabled={disabled}
    type="button"
    className="v2-ob-circle-nav"
    onClick={onClick}
    data-testid={dataTestId}
  >
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_back_circle.png')}
      alt=""
      className="v2-ob-circle-nav-icon"
      aria-hidden="true"
    />
    <span className="v2-ob-circle-nav-label">{label}</span>
  </button>
);

export interface SunnyChevronActionProps {
  label: string;
  disabled?: boolean;
  'aria-label'?: string;
  onClick: () => void;
  dataTestId?: string;
}

/** Iconic 2013 glossy emerald double-chevron launch button (zero rectangular box). */
export const SunnyChevronAction: React.FC<SunnyChevronActionProps> = ({
  label,
  disabled,
  'aria-label': ariaLabel,
  onClick,
  dataTestId,
}) => (
  <button
    aria-label={ariaLabel ?? label}
    disabled={disabled}
    type="button"
    className="v2-ob-chevron-nav"
    onClick={onClick}
    data-testid={dataTestId}
  >
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_quick_chevrons.png')}
      alt=""
      className="v2-ob-chevron-icon"
      aria-hidden="true"
    />
    <span className="v2-ob-chevron-label">{label}</span>
  </button>
);

export interface SunnyOrbButtonProps {
  label: string;
  'aria-label'?: string;
  subLabel?: string;
  form?: string;
  size?: 'md' | 'sm' | 'pact';
  disabled?: boolean;
  onClick?: () => void;
  dataTestId?: string;
}

/** Big circular radiant golden-sun primary CTA orb honoring 2013 original Login orb. */
export const SunnyOrbButton: React.FC<SunnyOrbButtonProps> = ({
  label,
  'aria-label': ariaLabel,
  subLabel,
  form,
  size = 'md',
  disabled = false,
  onClick,
  dataTestId,
}) => (
  <button
    aria-label={ariaLabel ?? label}
    type={form ? 'submit' : 'button'}
    form={form}
    className={`v2-ob-orb-cta${size === 'sm' ? ' v2-ob-orb-cta--sm' : size === 'pact' ? ' v2-ob-orb-cta--pact' : ''}`}
    disabled={disabled}
    onClick={onClick}
    data-testid={dataTestId}
  >
    <img
      src={assetUrl('./assets/v2/onboarding/sunny_orb_cta.png')}
      alt=""
      className="v2-ob-orb-cta-bg"
      aria-hidden="true"
    />
    <span className="v2-ob-orb-cta-text">
      <span className="v2-ob-orb-cta-main">{label}</span>
      {subLabel && <span className="v2-ob-orb-cta-sub">{subLabel}</span>}
    </span>
  </button>
);

export interface SunnyPillBadgeProps {
  children: React.ReactNode;
  className?: string;
  dataTestId?: string;
}

/** Smooth 3-slice cream-gold capsule badge (`sunny_pill_l/m/r.png`, zero sharp rectangular box edges). */
export const SunnyPillBadge: React.FC<SunnyPillBadgeProps> = ({
  children,
  className = '',
  dataTestId,
}) => (
  <span
    className={`v2-ob-sunny-pill-badge${className ? ` ${className}` : ''}`}
    data-testid={dataTestId}
  >
    <span className="v2-ob-input-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-ob-input-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-ob-input-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-ob-input-cap" />
    </span>
    <span className="v2-ob-sunny-pill-label">{children}</span>
  </span>
);

export interface SculptedInputProps {
  id: string;
  name?: string;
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
  /** 'card' uses clean warm-navy ink labels inside bright pearl sanctuary cards; 'sky' uses white outlined sky labels */
  labelSurface?: 'sky' | 'card';
  trailingAction?: React.ReactNode;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  dataTestId?: string;
}

/**
 * Airy sunny cream-ivory 3-Slice rounded pill input (`sunny_pill_l/m/r.png`).
 * Smooth semicircular ends, deep ink contrast, zero harsh rectangular corners.
 */
export const SculptedInput: React.FC<SculptedInputProps> = ({
  id,
  name,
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
  labelSurface = 'card',
  trailingAction,
  inputRef,
  dataTestId,
}) => {
  const [focused, setFocused] = useState(false);

  return (
    <div className={`v2-ob-field v2-ob-field--${labelSurface}`}>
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
            src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
            alt=""
            className="v2-ob-input-cap"
          />
          <img
            src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
            alt=""
            className="v2-ob-input-mid"
          />
          <img
            src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
            alt=""
            className="v2-ob-input-cap"
          />
        </div>
        <input
          ref={inputRef}
          id={id}
          name={name}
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
