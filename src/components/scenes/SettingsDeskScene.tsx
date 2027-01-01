import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { getPerfSnapshot, type PerfPreference } from '../../engine/perfProfile.ts';
import { useWideLandscapeStageWidth } from '../../utils/stageViewportFit.ts';
import { useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import { Art, Badge, Scene } from './Scene.tsx';
import './SettingsDeskScene.css';

const painted = (id: string) => './assets/v3-scenes/b2-settings-' + id + '.webp';

export function DeskButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className="desk-btn" {...props}>{children}</button>;
}

export function DeskVolume({ label, name, volume, change }: {
  label: string; name: string; volume: number; change: (value: number) => void;
}) {
  return <label className="desk-volume">{label}
    <span>
      <input type="range" aria-label={name} value={Math.round(volume * 100)} min={0} max={100}
        onChange={e => change(e.currentTarget.valueAsNumber / 100)} />
    </span>
  </label>;
}

function Instrument({ art }: { art: string }) {
  return <span className="desk-instrument">
    <Art path={painted(art)} />
    <Sparkle aria-hidden className="sc-glint" size={13} />
    <Sparkle aria-hidden className="sc-glint" size={13} />
    <Sparkle aria-hidden className="sc-glint" size={8} />
    <Sparkle aria-hidden className="sc-glint" size={8} />
  </span>;
}

function Lever({ label, art, enabled, toggle, state }: {
  label: string; art: string; enabled: boolean; toggle: () => void; state: string;
}) {
  return <button type="button" className="desk-axis" role="switch" aria-label={label} aria-checked={enabled}
    onClick={toggle} data-axis={art}>
    <strong>{label}</strong>
    <Instrument art={art} />
    <span className="desk-lever"><Art path={painted('on')} /><b>{state}</b></span>
  </button>;
}

const LEVELS = [['saver', '省电'], ['balanced', '流畅'], ['ultra', '高清']] as const;
interface DeskProps {
  muted: boolean; toggleSound: () => void;
  autoHeal: boolean; toggleHeal: () => void;
  pref: PerfPreference; choose: (value: PerfPreference) => void;
  opened: boolean; open: () => void; close: () => void;
  title: string; children: ReactNode;
}

export function SettingsDeskScene({ muted, toggleSound, autoHeal, toggleHeal, pref, choose,
  opened, open, close, title, children }: DeskProps) {
  const content = useRef<HTMLDivElement>(null);
  const ledger = useRef<HTMLDivElement>(null);
  useWideLandscapeStageWidth(content, '--desk-stage-width');
  useV2FocusTrap(ledger, opened);
  const current = pref === 'auto' ? getPerfSnapshot().tier : pref;
  return <Scene id="settings" title="游戏设置" background="b2-settings-desk" onClose={close}>
    <div ref={content} data-modal-body="true" className="desk-content" data-open={opened}>
      <div className="desk-table" inert={opened}>
        <h2>游戏设置</h2>
        <div className="sc-tools desk-tools">
          <Badge icon={painted('key')} onClick={open} aria-expanded={opened}>更多设置</Badge>
        </div>
        <Lever label="声音" art="sound" enabled={!muted} toggle={toggleSound} state={muted ? '已静音' : '已开启'} />
        <div className="desk-axis" role="group" data-axis="lens" aria-label="画质与省电模式">
          <strong>画质</strong>
          <Instrument art="lens" />
          <div className="desk-levels" data-tier={current}>
            <Art path={painted('levels')} />
            {LEVELS.map(([id, label]) => <button type="button" aria-pressed={current === id}
              key={id} onClick={() => choose(id)}>{label}</button>)}
          </div>
        </div>
        <Lever label="战后自动回血" art="potion" enabled={autoHeal} toggle={toggleHeal}
          state={autoHeal ? '自动满血' : '手动治疗'} />
      </div>
      {opened && <div className="desk-dismiss" onClick={close} />}
      <div className="desk-book" ref={ledger} role="dialog" aria-modal="true" aria-label={title} inert={!opened}>
        <Art className="desk-leather" path={painted('ledger')} />
        <div className="desk-paper">
          <header><Art path={painted('key')} /><h3>{title}</h3></header>
          <Art className="desk-rule" path={painted('rule')} />
          <div className="desk-scroll" key={title}>{children}</div>
          <button type="button" className="desk-close" onClick={close} data-v2-autofocus="true">
            {title === '更多设置' ? '收起手账' : '返回手账'}
          </button>
        </div>
      </div>
    </div>
  </Scene>;
}
