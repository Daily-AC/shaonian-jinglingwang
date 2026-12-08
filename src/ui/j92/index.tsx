import React, { useEffect } from 'react';
import { assetUrl } from '../../utils/assetUrl.ts';
import { UI_ICONS, type UiIconKey } from '../../components/FlashChrome.tsx';

/**
 * Reusable 2013 red-white-yellow-triangle Sinomon Pokéball emblem
 * (exact silhouette from 7k7k_v1_01b server list & 7k7k_v1_01 empty role cards).
 */
export const J92PokeOrb: React.FC<{
  size?: number;
  variant?: 'normal' | 'dim' | 'watermark' | 'friend';
  className?: string;
}> = ({ size = 38, variant = 'normal', className }) => {
  if (variant === 'watermark') {
    return (
      <svg width={size} height={size} viewBox="0 0 120 120" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="j92WmBall" cx="42%" cy="30%" r="68%">
            <stop offset="0%" stopColor="#6D2014" stopOpacity="0.44" />
            <stop offset="65%" stopColor="#350B06" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#120302" stopOpacity="0.02" />
          </radialGradient>
        </defs>
        <circle cx="60" cy="60" r="54" fill="url(#j92WmBall)" />
        <ellipse cx="46" cy="36" rx="18" ry="11" fill="#A84A32" opacity="0.22" transform="rotate(-22 46 36)" />
        <path
          d="M10 60 H36 L44 74 H76 L84 60 H110"
          fill="none"
          stroke="#7A2414"
          strokeWidth="7"
          strokeLinejoin="round"
          opacity="0.38"
        />
        <polygon points="60,42 78,74 42,74" fill="#8C2A16" opacity="0.42" />
      </svg>
    );
  }

  const isDim = variant === 'dim';
  const topColor = variant === 'friend' ? '#2563EB' : isDim ? '#5A2116' : '#E01E16';
  const topHi = variant === 'friend' ? '#93C5FD' : isDim ? '#8E3E2A' : '#FF7C6E';
  const botColor = isDim ? '#33120B' : '#F4F4F0';
  const triColor = isDim ? '#8C4326' : '#FFE038';
  const ringStroke = isDim ? '#2A0D07' : '#260804';

  return (
    <svg width={size} height={size} viewBox="0 0 44 44" className={className} aria-hidden="true">
      <circle cx="22" cy="22" r="20" fill={botColor} stroke={ringStroke} strokeWidth="2.8" />
      <path d="M2.5 22 A19.5 19.5 0 0 1 41.5 22 L33 22 L29 27 L15 27 L11 22 Z" fill={topColor} />
      <path d="M2.5 22 H11 L15 27 H29 L33 22 H41.5" fill="none" stroke={ringStroke} strokeWidth="2.8" strokeLinejoin="round" />
      <ellipse cx="15" cy="12" rx="6.2" ry="3.6" fill={topHi} opacity={isDim ? 0.35 : 0.82} transform="rotate(-25 15 12)" />
      <polygon
        points="22,16.5 28.8,27.5 15.2,27.5"
        fill={triColor}
        stroke={ringStroke}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <circle cx="22" cy="22" r="19.5" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
    </svg>
  );
};

/**
 * Full-stage 960x560 obsidian-crimson 2013 theater shell
 * (shared by LoginScreen, Role Select, and ServerSelectScreen).
 */
export const J92StageShell: React.FC<{
  title: string;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  footer?: React.ReactNode;
  innerStyle?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ title, leftSlot, rightSlot, footer, innerStyle, children }) => (
  <div className="j92-shell">
    <div className="j92-shell-watermark" aria-hidden="true">
      <div style={{ position: 'absolute', left: -34, top: 86, opacity: 0.72 }}>
        <J92PokeOrb size={240} variant="watermark" />
      </div>
      <div style={{ position: 'absolute', right: -34, top: 86, opacity: 0.72 }}>
        <J92PokeOrb size={240} variant="watermark" />
      </div>
    </div>
    <div className="j92-shell-corner-tl" aria-hidden="true" />
    <div className="j92-shell-corner-tr" aria-hidden="true" />

    <header className="j92-shell-topbar">
      <div className="j92-shell-topbar-left">{leftSlot}</div>
      <div className="j92-shell-crown">{title}</div>
      <div className="j92-shell-topbar-right">{rightSlot}</div>
    </header>

    <div className={`j92-shell-inner${footer ? ' has-footer' : ''}`} style={innerStyle}>
      {children}
    </div>

    {footer && <footer className="j92-shell-footer">{footer}</footer>}
  </div>
);

/**
 * Floating chamfered 2013 espresso modal window (zero backdrop-filter!).
 */
export const J92Modal: React.FC<{
  title: string;
  icon?: UiIconKey;
  width?: number;
  height?: number;
  onClose: () => void;
  closeOnBackdrop?: boolean;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  bodyStyle?: React.CSSProperties;
  children: React.ReactNode;
}> = ({
  title,
  icon,
  width = 820,
  height = 508,
  onClose,
  closeOnBackdrop = true,
  headerRight,
  footer,
  bodyStyle,
  children,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="j92-modal-backdrop"
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="j92-win"
        style={{ width, height }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="j92-win-head">
          <div className="j92-win-title">
            {icon && (
              <img
                src={assetUrl(UI_ICONS[icon])}
                alt=""
                width={22}
                height={22}
                draggable={false}
                style={{ width: 22, height: 22, objectFit: 'contain' }}
              />
            )}
            <span>{title}</span>
          </div>
          {headerRight && <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{headerRight}</div>}
          <button
            type="button"
            className="j92-win-close"
            onClick={onClose}
            aria-label="关闭"
            title="关闭 (Esc)"
          >
            ×
          </button>
        </div>

        <div className="j92-win-body" style={bodyStyle}>
          {children}
        </div>

        {footer && <div className="j92-win-foot">{footer}</div>}
      </div>
    </div>
  );
};

export const J92Section: React.FC<{
  title: React.ReactNode;
  right?: React.ReactNode;
  style?: React.CSSProperties;
  bodyStyle?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ title, right, style, bodyStyle, children }) => (
  <section className="j92-section" style={style}>
    <div className="j92-section-head">
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{title}</span>
      {right}
    </div>
    <div className="j92-section-body" style={bodyStyle}>
      {children}
    </div>
  </section>
);

export const J92Toggle: React.FC<{
  on: boolean;
  onLabel?: string;
  offLabel?: string;
  onClick: () => void;
  ariaLabel?: string;
}> = ({ on, onLabel = '开', offLabel = '关', onClick, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={ariaLabel}
    className={`j92-toggle ${on ? 'is-on' : 'is-off'}`}
    onClick={onClick}
  >
    {on ? onLabel : offLabel}
  </button>
);

export interface J92ChoiceOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
}

export function J92ChoiceGroup<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: ReadonlyArray<J92ChoiceOption<T>>;
  onChange: (next: T) => void;
  ariaLabel?: string;
}): React.ReactElement {
  return (
    <div className="j92-choices" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            className={`j92-choice${active ? ' is-active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export const J92Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'copper' | 'gold' | 'green' | 'blue' | 'danger';
  }
> = ({ variant = 'copper', className = '', type = 'button', ...rest }) => (
  <button
    type={type}
    className={`j92-btn j92-btn-${variant}${className ? ` ${className}` : ''}`}
    {...rest}
  />
);
