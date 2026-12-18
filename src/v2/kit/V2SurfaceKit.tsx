import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import './V2SurfaceKit.css';

function art(path: string) {
  return <img src={assetUrl(path)} draggable={false} alt="" onError={(e) => applyLocalAssetFallback(e.currentTarget)} />;
}

interface FrameProps {
  modalId: string;
  heading: string;
  subtitle?: string;
  quota?: ReactNode;
  width?: number;
  height?: number;
  children: ReactNode;
  onClose: () => void;
  onEscape?: () => void;
  closeAttrs?: Record<string, string>;
}

export function V2ModalFrame({
  modalId, heading, subtitle, quota, width = 1000, height = 580, children,
  onClose, onEscape = onClose, closeAttrs,
}: FrameProps) {
  const root = useRef<HTMLDivElement>(null);
  useV2FocusTrap(root, true);
  useV2EscapeHatch(modalId, true, onEscape, 76);
  // Retain the original shell/backdrop hooks for the live geometry and hit-test probes.
  return (
    <div
      className="v2-kit-mask v2-sh-backdrop"
      data-v2-modal={modalId}
      onClick={(e) => { if (e.currentTarget === e.target) onClose(); }}
    >
      <div ref={root} className="v2-kit-frame v2-sh-shell" style={{ width, height }}
        role="dialog" aria-modal="true" aria-label={heading} data-modal={modalId}>
        <div className="v2-kit-board" style={paperStyle()}>
          <div className="v2-kit-banner">
            {art('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            <h2>{heading}</h2>
          </div>
          <button type="button" className="v2-kit-close" aria-label={`关闭${heading}`} onClick={onClose} {...closeAttrs}>
            {art('./assets/v2/overworld/btn_close_round.png')}
          </button>
          {quota != null && <div className="v2-kit-quota">{quota}</div>}
          {subtitle && <p className="v2-kit-sub">{subtitle}</p>}
          <div className="v2-kit-content" data-modal-body="true">{children}</div>
        </div>
      </div>
    </div>
  );
}

// The same 80px corners as the post-battle panel, without loading its sprites or CSS.
function paperStyle() {
  return { borderImageSource: `url("${assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}")` };
}

interface TabsProps<T extends string> {
  tabs: readonly { id: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  dataAttr?: `data-${string}`;
}

function PillArt() {
  return (
    <span className="v2-kit-pill">
      {art('./assets/v2/onboarding/sunny_pill_l.png')}
      {art('./assets/v2/onboarding/sunny_pill_m.png')}
      {art('./assets/v2/onboarding/sunny_pill_r.png')}
    </span>
  );
}

export function V2TabsBar<T extends string>({ tabs, value, onChange, label, dataAttr }: TabsProps<T>) {
  return (
    <div className="v2-kit-tabs" role="group" aria-label={label}>
      {tabs.map((tab) => (
        <button type="button" key={tab.id} aria-pressed={tab.id === value} disabled={tab.disabled}
          onClick={() => onChange(tab.id)} {...(dataAttr && { [dataAttr]: tab.id })}>
          <PillArt />
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}

interface CardProps {
  illustration?: ReactNode;
  heading: string;
  meta?: readonly [string, string?];
  action?: ReactNode;
  selected?: boolean;
}

export function V2PaperCard({ illustration, heading, meta, action, selected }: CardProps) {
  return (
    <section className="v2-kit-card" style={paperStyle()} data-selected={selected}>
      {illustration}
      <h3>{heading}</h3>
      {meta && <div className="v2-kit-meta">{meta[0]}{meta[1] && <><br />{meta[1]}</>}</div>}
      {action}
    </section>
  );
}

const plates = {
  gold: './assets/v2/story/story_cta_amber.png',
  emerald: './assets/v2/postbattle/sunny_btn_sky.png',
  sky: './assets/v2/postbattle/sunny_btn_sky.png',
  coral: './assets/v2/postbattle/sunny_btn_coral.png',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof plates | 'wood' };

export function V2GameButton({ tone = 'gold', children, className = '', ...props }: ButtonProps) {
  return (
    <button type="button" className={`v2-kit-cta ${className}`} data-tone={tone} {...props}>
      {tone === 'wood' ? <PillArt /> : art(plates[tone])}
      <span>{children}</span>
    </button>
  );
}

export function V2QuotaStrip({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="v2-kit-count">
      <span>{label}</span>
      {max > 0 && <progress aria-label={label} value={value} max={max} />}
      <strong>{value} / {max}</strong>
    </div>
  );
}

export function V2EmptyState({ heading, hint, icon = './assets/v2/overworld/icon_story_scroll.png', action }: {
  heading: string; hint?: string; icon?: string; action?: ReactNode;
}) {
  return <V2PaperCard heading={heading} illustration={<div className="v2-kit-empty">{art(icon)}</div>}
    meta={hint ? [hint] : undefined} action={action} />;
}
