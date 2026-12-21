import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Sparkle, X } from 'lucide-react';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import './Scene.css';

export function Art({ path, alt = '', className }: { path: string; alt?: string; className?: string }) {
  return <img className={className} src={assetUrl(path)} alt={alt} draggable={false}
    onError={(e) => applyLocalAssetFallback(e.currentTarget)} />;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function Badge({ icon, children, ...props }: ButtonProps & { icon: string }) {
  return <button type="button" className="sc-badge" {...props}>
    <Art path={icon} />{children}
  </button>;
}

export function SceneAction({ plate, children, ...props }: ButtonProps & { plate: 'match' | 'gift' | 'deer' }) {
  return <button type="button" className="sc-action" data-plate={plate} {...props}>
    <Art path={'./assets/v3-scenes/' + plate + '.webp'} />
    <span>{children}</span>
    <Sparkle aria-hidden size={19} /><Sparkle aria-hidden size={13} /><Sparkle aria-hidden size={9} />
  </button>;
}

type Panel = { title: string; content: ReactNode; close: () => void; side?: 'left' | 'right' | 'center' };

function Drawer({ title, content, close, side = 'right' }: Panel) {
  const ref = useRef<HTMLDivElement>(null);
  useV2FocusTrap(ref, true);
  return (
    <div className="sc-shade" data-side={side} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} className="sc-paper" role="dialog" aria-label={title} aria-modal="true">
        <header><h2>{title}</h2><button type="button" aria-label={'关闭' + title} onClick={close}><X /></button></header>
        {content}
      </div>
    </div>
  );
}

export function Scene({ id, title, background, children, onClose, panel }: {
  id: string; title: string; background: string; children: ReactNode; onClose: () => void; panel?: Panel;
}) {
  const root = useRef<HTMLDivElement>(null);
  useV2FocusTrap(root, true);
  useV2EscapeHatch(id, true, panel?.close ?? onClose, 76);
  return (
    <div className="v2-sh-backdrop sc-mask" data-v2-modal={id}>
      <div ref={root} className="v2-sh-shell sc-scene" role="dialog" data-modal={id} aria-label={title} aria-modal="true">
        <div className="sc-stage" data-scene={id} inert={!!panel}>
          <Art className={'sc-art sc-art-' + background} path={'./assets/v3-scenes/' + background + '.webp'} />
          <button className="sc-back" type="button" aria-label={'返回，关闭' + title} onClick={onClose}>
            <Art path="./assets/v2/onboarding/sunny_back_circle.png" />
          </button>
          {children}
        </div>
        {panel && <Drawer {...panel} />}
      </div>
    </div>
  );
}
