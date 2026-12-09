import React, { useEffect, useState } from 'react';

export interface InlineSpinnerProps {
  size?: number;
  tone?: 'gold' | 'ink' | 'light';
  className?: string;
  label?: string;
}

/**
 * Crisp 2013-Flash / Ghibli animated loading ring (zero emoji, zero backdrop-filter).
 */
export const InlineSpinner: React.FC<InlineSpinnerProps> = ({
  size = 15,
  tone = 'gold',
  className = '',
  label,
}) => (
  <span
    className={`fux-spinner fux-spinner--${tone} ${className}`.trim()}
    style={{ width: size, height: size }}
    role={label ? 'status' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  >
    <svg viewBox="0 0 24 24" width={size} height={size} className="fux-spinner-svg">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeOpacity="0.24"
      />
      <path
        d="M12 3a9 9 0 0 1 8.5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
    </svg>
  </span>
);

export interface LazyModalLoadingOverlayProps {
  label?: string;
  sublabel?: string;
  delayMs?: number;
  onCancel?: () => void;
}

/**
 * Stage-centered friendly loading card while an uncached modal / story bundle loads.
 * Delays appearance slightly (default 120ms) so already-cached modals never flash.
 */
export const LazyModalLoadingOverlay: React.FC<LazyModalLoadingOverlayProps> = ({
  label = '正在翻开画卷…',
  sublabel = '稍等片刻就好哦',
  delayMs = 120,
  onCancel,
}) => {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  if (!visible) return null;

  return (
    <div className="fux-lazy-backdrop" role="status" aria-live="polite" aria-label={label}>
      <div className="fux-lazy-card">
        <div className="fux-lazy-orb">
          <InlineSpinner size={30} tone="gold" />
        </div>
        <div className="fux-lazy-copy">
          <div className="fux-lazy-title">{label}</div>
          {sublabel && <div className="fux-lazy-sub">{sublabel}</div>}
        </div>
        {onCancel && (
          <button
            type="button"
            className="fux-lazy-cancel"
            onClick={onCancel}
            aria-label="取消打开"
          >
            先逛逛
          </button>
        )}
      </div>
    </div>
  );
};
