import { useState, type ComponentProps, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { canVisit, isIsland, SITES, tourRank } from '../../data/exp1World.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { MAPS, PLAYABLE_GYMS } from '../../data/world.ts';
import { DREAM_MS, dreamAt, dreamCap, dreamRemaining, progressAt } from '../../engine/islandTour.ts';
import type { DreamPortal } from '../../v2/island/DreamPortal.tsx';
import { ActivityAlbum } from './MeicaoluScene.tsx';
import { Art, Badge, Scene } from './Scene.tsx';
import './DreamPortalScene.css';

export interface DreamEvent {
  portal: Omit<ComponentProps<typeof DreamPortal>, 'onClassic'> | null;
  classic: boolean;
  showClassic: (open: boolean) => void;
  species: string;
  remaining: number | null;
  cap: number;
  needle: number;
  running: boolean;
  busy: boolean;
  action: { label: string; onClick: () => void; disabled: boolean };
  change?: () => void;
  battle?: { disabled: boolean; start: () => Promise<void> };
}

export type ActivitySceneProps = Omit<ComponentProps<typeof ActivityAlbum>, 'current'> & { onClose: () => void };

export function ActivityTools({ rules, onRules, onAlbum, disabled, hasNewYearBonus }: {
  rules: string; onRules: () => void; onAlbum: () => void; disabled?: boolean; hasNewYearBonus?: boolean;
}) {
  return <>
    <button
      type="button"
      className="festival-book"
      data-ny27-dot={hasNewYearBonus ? 'true' : undefined}
      onClick={onAlbum}
      disabled={disabled}
    >
      <Art path="./assets/v3-scenes/album.webp" />切换活动
    </button>
    <div className="sc-tools festival-tools">
      <Badge icon="./assets/ui/icon_guide.png" onClick={onRules} disabled={disabled}>{rules}</Badge>
    </div>
  </>;
}

export function FestivalAction({ art, label, disabled, onClick }: {
  art: string; label: string; disabled?: boolean; onClick: () => void;
}) {
  return <button className="sc-action festival-action" data-art={art} type="button" disabled={disabled}
    onClick={e => { if (e.detail < 2) onClick(); }}>
    <Art path={'./assets/v3-scenes/' + art + '.webp'} /><span>{label}</span>
    <Sparkle aria-hidden size={15} /><Sparkle aria-hidden size={11} /><Sparkle aria-hidden size={8} />
  </button>;
}

function destination({ now, save, travel, onRoutes }: NonNullable<DreamEvent['portal']>) {
  const { map, species } = dreamAt(now);
  const rank = tourRank(save.badges);
  const open = rank >= 5 && canVisit(map, save.badges);
  const progress = progressAt(save, now);
  return {
    town: MAPS[map], species, remaining: dreamRemaining(progress), cap: dreamCap(progress), open,
    required: isIsland(map) ? SITES[map][1] : 5,
    next: open ? undefined : PLAYABLE_GYMS[rank],
    visit: () => travel(map),
    routes: () => onRoutes(isIsland(map) ? map : 'saifan'),
  };
}

function MirrorArt({ species, name }: { species: string; name: string }) {
  return <>
    <span className="dream-pet"><Art path={getSpriteAssetPath(species)} alt={name} /></span>
    <Sparkle aria-hidden className="sc-glint" size={14} />
    <Sparkle aria-hidden className="sc-glint" size={16} />
    <Sparkle aria-hidden className="sc-glint" size={7} />
  </>;
}

export function DreamPortalScene({ event, activities, select, onClose, onOpenNewYearModal, quota }: ActivitySceneProps & {
  event: DreamEvent; quota?: ReactNode;
}) {
  const { portal, classic, showClassic, running, busy, action, change, battle, remaining, cap } = event;
  const [panel, setPanel] = useState<'album' | 'rules' | 'route' | 'refill'>();
  const close = () => setPanel(undefined);
  const target = portal && !classic ? destination(portal) : null;
  const next = target?.next;
  const refilling = Boolean(portal?.refilling);
  const exhausted = target?.open && !target.remaining;
  const canRefill = portal?.voucherEnabled && (portal.voucherBalance ?? 0) > 0 && !!portal.onRefillDream;
  const name = getSpecies(target?.species ?? event.species).name;
  const trials = remaining === null ? '读取次数中' : Number.isFinite(remaining) ? `还剩 ${remaining} 次` : '不限次数';
  const count = target ? `今日剩 ${target.remaining} / ${target.cap} 次`
    : remaining !== null && Number.isFinite(remaining) ? `试炼剩 ${remaining} / ${cap} 次` : trials;
  const primary = target ? {
    label: next ? '查看解锁路线' : refilling ? '补充中…' : exhausted ? '重置券 +1 次' : `进入幻梦（${DREAM_MS / 1000}秒）`,
    disabled: refilling,
    onClick: next ? () => setPanel('route') : exhausted ? () => setPanel('refill') : target.visit,
  } : action;
  const drawer = panel === 'album' ? {
    title: '切换活动',
    content: (
      <ActivityAlbum
        activities={activities}
        current="dream"
        select={id => { close(); select(id); }}
        onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
      />
    ),
  } : panel === 'refill' && target && exhausted ? {
    title: '补充幻梦次数',
    content: <>
      <p>今天已挑战 {target.cap} 次。用 1 张活动重置券再挑战一次吗？</p>
      <p>{portal?.voucherEnabled ? `持有 ${portal.voucherBalance} 张重置券` : '联网登录后可使用重置券。'}</p>
      <button className="sc-confirm" type="button" disabled={!canRefill || refilling}
        onClick={() => { close(); portal?.onRefillDream?.(); }}>使用 1 张重置券</button>
      <button className="sc-secondary" type="button" disabled={refilling} onClick={target.visit}>前往{target.town.name}</button>
    </>,
  } : panel === 'route' && target && next ? {
    title: '解锁' + target.town.name,
    content: <>
      <p>集齐前 {target.required} 馆的勋章就能进入。先去{next.city}的{next.name}，赢得{next.badgeName}。</p>
      <button className="sc-confirm" type="button" onClick={target.routes}>查看环岛路线</button>
      <button className="sc-secondary" type="button" onClick={() => { close(); showClassic(true); }}>先玩怀旧试炼</button>
    </>,
  } : panel ? {
    title: target ? '幻梦空间' : '怀旧试炼',
    content: target ? <>
      <p>星门每小时通往一座城镇。现在去{target.town.name}，能遇到{name}。</p>
      <p>每天可免费挑战 3 次，用完后可以用重置券加次。到达后开始对抗，在 {DREAM_MS / 1000} 秒内连点或按空格削弱精灵，再进入捕捉战。</p>
      <p>点怀表可玩怀旧试炼，单独计次，不需要勋章。</p>
    </> : <>
      <p>点击「锁定星光」或按空格停住指针。命中金心直接收服，停在绿色区能削弱精灵，再试试捕捉或对战。</p>
      <p>怀旧试炼 · {trials}</p>
      {quota}
    </>,
  } : undefined;
  const back = classic && portal && !running && !busy && !battle ? () => showClassic(false) : onClose;

  return <Scene id="activities_hub" title={target ? '幻梦空间' : '怀旧试炼'} background="b3-dream-portal" onClose={back}
    panel={drawer && { ...drawer, close, side: panel === 'album' ? 'center' : 'right' }}>
    <div className="festival-stage dream-portal" data-classic={classic}>
      <div className="dream-gate">
        <Art className="dream-mobile-art" path="./assets/v3-scenes/b3-dream-portal.webp" />
        {target ? (
          <button type="button" className="dream-mirror" onClick={primary.onClick} disabled={primary.disabled}
            aria-label={target.town.name + ' · ' + name + '，' + primary.label} data-locked={!!next}>
            <span className="dream-town"><Art path={target.town.bgImage} alt={target.town.name} /></span>
            <MirrorArt species={target.species} name={name} />
            <span className="dream-caption">{target.town.name} · {name}</span>
            {next && <span className="dream-lock">缺少{next.badgeName}<br />先去{next.city} · {next.name}</span>}
          </button>
        ) : (
          <div className="dream-mirror">
            <MirrorArt species={event.species} name={name} />
            <span className="dream-caption">{name}</span>
          </div>
        )}
      </div>
      <h2>{target ? '幻梦空间' : '怀旧试炼'}<Sparkle aria-hidden className="sc-glint" size={16} /><Sparkle aria-hidden className="sc-glint" size={13} /></h2>
      {target ? (
        <button className="dream-watch" type="button" aria-label="进入怀旧试炼" disabled={refilling} onClick={() => showClassic(true)}>
          <Art path="./assets/v3-scenes/b3-dream-watch.webp" className="dream-clock" />
          <span><Art path="./assets/v3-scenes/b2-builder-wing.webp" />怀旧试炼</span>
          <small>独立次数 · {trials}</small>
          <Sparkle aria-hidden className="sc-glint" size={14} /><Sparkle aria-hidden className="sc-glint" size={10} />
        </button>
      ) : (
        <div className="dream-trial">
          <strong>绿区削弱 · 金心收服</strong>
          <div className="w3-dream-meter" aria-label="星光共鸣判定区"><span style={{ left: event.needle + '%' }} /></div>
          {battle
            ? <button type="button" disabled={battle.disabled} onClick={battle.start}><Art path="./assets/v3-scenes/b2-builder-wing.webp" />进入虚弱对战</button>
            : <button type="button" disabled={!change} onClick={change}><Art path="./assets/v3-scenes/b2-builder-wing.webp" />换一只精灵</button>}
        </div>
      )}
      <ActivityTools
        rules="玩法"
        onRules={() => setPanel('rules')}
        onAlbum={() => setPanel('album')}
        disabled={running || busy || refilling}
        hasNewYearBonus={Boolean(onOpenNewYearModal)}
      />
      <div className="dream-count" role="status"><Art path="./assets/v3-scenes/b2-flip-bronze.webp" />{count}</div>
      <FestivalAction art="b3-dream-moonkey" {...primary} />
    </div>
  </Scene>;
}
