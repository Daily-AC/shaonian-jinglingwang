import { useState } from 'react';
import { Sparkle } from 'lucide-react';
import { MEICAOLU_WEAKEN_STAMPS } from '../../engine/core.ts';
import { getSpriteAssetPath } from '../../data/sprites.ts';
import type { ActivityHubTab } from '../V3DailyModals.tsx';
import { Art, Badge, Scene, SceneAction } from './Scene.tsx';
import './MeicaoluScene.css';

const albumArt: Record<ActivityHubTab, string> = {
  meicaolu: getSpriteAssetPath('meicaolu'),
  dream: getSpriteAssetPath('shuiyuehu'),
  dragon: getSpriteAssetPath('xiannvlong'),
  king_road: './assets/v2/badges/badge_victory.png',
  flip: './assets/ui/hud_blessing_star.png',
  weather: getSpriteAssetPath('mogudashi'),
};

const buds = Array.from({ length: 20 }, (_, index) => ({
  x: 29 + 26.3 * index, y: 56 + 19 * Math.sin(index / 4.3 - .8) + 3 * Math.sin(index / 1.77),
  above: index % 2 === 0,
}));
const vine = '-23,70 ' + buds.map(({ x, y }) => x + ',' + y).join(' ');

export function ActivityAlbum({ activities, current, select, onOpenNewYearModal }: {
  activities: readonly { id: ActivityHubTab; title: string }[];
  current: ActivityHubTab;
  select: (id: ActivityHubTab) => void;
  onOpenNewYearModal?: () => void;
}) {
  return (
    <div className="grove-album" aria-label="活动页签" role="group">
      {onOpenNewYearModal && (
        <button
          type="button"
          className="grove-ny27-banner"
          data-testid="hub-ny27-btn"
          onClick={onOpenNewYearModal}
        >
          <span className="grove-ny27-orb" aria-hidden="true">
            <Art path="./assets/sprites/nianshou_shiny.png" />
          </span>
          <span className="grove-ny27-copy">
            <strong>
              <Art path="./assets/v2/battle/hud_star_gold.png" className="grove-ny27-star" />
              2027 元旦限定 · 满配神兽年兽
            </strong>
            <small>黄金三星 · 满级 100 · 五品异色 · 6×31 全满个体</small>
          </span>
          <span className="grove-ny27-go">
            <Art path="./assets/ui/ny27_cta_button.png" className="grove-ny27-go-art" />
            <span className="grove-ny27-go-label">立即迎回</span>
          </span>
        </button>
      )}
      {activities.map(({ id, title }) => (
        <button type="button" key={id} data-activity-tab={id} aria-pressed={id === current} onClick={() => select(id)}>
          <Art path={albumArt[id]} />{title}
        </button>
      ))}
    </div>
  );
}

function Vine({ progress, onClick }: { progress: number; onClick: () => void }) {
  return <button className="grove-vine" type="button" aria-label={`幸运蓄力 ${progress} / 20，查看玩法`} onClick={onClick}>
    <svg viewBox="0 0 566 119" aria-hidden>
      {['#203311', '#629426', '#d1dc4d'].map((stroke, i) =>
        <polyline key={stroke} points={vine} stroke={stroke} strokeWidth={[14, 9, 3][i]} strokeLinejoin="round" fill="none" />)}
    </svg>
    {buds.map(({ x, y, above }, i) => (
      <span key={i} className="grove-leaf" data-lit={i < progress} data-next={i === progress}
        style={{ left: x / 5.66 + '%', top: (y + (above ? -15 : 15)) / 1.19 + '%', rotate: (above ? 28 : -211) + 7 * Math.cos(i) + 'deg' }}>
        <Art path={i < progress ? './assets/v3-scenes/leaf.webp' : './assets/v3-scenes/bud.webp'} />
      </span>
    ))}
  </button>;
}

export interface DeerEvent {
  progress: number;
  claimed: boolean;
  stamps: number;
  counters: string;
  challenge: (weakened: boolean) => void;
  claim: () => void;
}

export function MeicaoluScene({ event, activities, select, onClose, onOpenNewYearModal }: {
  event: DeerEvent;
  activities: readonly { id: ActivityHubTab; title: string }[];
  select: (id: ActivityHubTab) => void;
  onClose: () => void;
  onOpenNewYearModal?: () => void;
}) {
  const { progress, claimed, stamps, counters, challenge, claim } = event;
  const ready = progress === 20 && !claimed;
  const [panel, setPanel] = useState<'album' | 'rules' | 'stamps'>();
  const close = () => setPanel(undefined);
  const rules = () => setPanel('rules');
  const cost = MEICAOLU_WEAKEN_STAMPS;
  const status = claimed ? '已领走，还能再挑战' : ready ? '蓄力已满，带它回家吧' : `再赢 ${20 - progress} 次就能领走它`;
  const primaryAction = () => {
    if (ready) claim();
    else challenge(false);
  };
  const title = panel === 'stamps' ? '邮票削弱' : panel === 'album' ? '切换活动' : '美草鹿传说';
  const content = panel === 'album' ? (
    <ActivityAlbum
      activities={activities}
      current="meicaolu"
      select={id => { close(); select(id); }}
      onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
    />
  ) : panel === 'stamps' ? (
    <>
      <strong className="grove-policy">进入战斗才扣除，开战前全队倒下不扣票</strong>
      <p>本次美草鹿从 Lv.60 降到 Lv.48。<br />持有 {stamps.toLocaleString()} 张邮票{stamps < cost && `，还差 ${cost - stamps} 张`}</p>
      <button className="sc-confirm" type="button" disabled={stamps < cost} onClick={() => challenge(true)}>花 {cost} 邮票挑战</button>
      <button className="sc-secondary" type="button" onClick={() => challenge(false)}>普通挑战 · 不花邮票</button>
    </>
  ) : (
    <>
      <p>每次获胜都能点亮一片叶子，集齐 20 片就能领走美草鹿。拿到 S 级评价也能直接带它回家。</p>
      <p>幸运蓄力 {progress} / 20 · {status}</p>
      <p>推荐伙伴 · {counters}</p>
      <button className="sc-confirm" type="button" onClick={() => challenge(false)}>{ready ? '继续挑战' : '挑战美草鹿'} · Lv.60</button>
    </>
  );

  return <Scene id="activities_hub" title="美草鹿传说" background="forest" onClose={onClose}
    panel={panel && { title, close, content, side: panel === 'album' ? 'center' : 'right' }}>
    <div className="grove" data-ready={ready}>
      <div className="grove-deer">
        <Art path={albumArt.meicaolu} alt="美草鹿" />
        <Sparkle aria-hidden className="sc-glint" size={16} /><Sparkle aria-hidden className="sc-glint" size={11} />
      </div>
      <h2>美草鹿传说</h2>
      <Vine progress={progress} onClick={rules} />
      <div className="grove-count"><b>{progress}</b> / 20 <span>{status}</span></div>
      <div className="grove-tracks"><Art path="./assets/v3-scenes/tracks.webp" /><Art path="./assets/v3-scenes/tracks.webp" /></div>
      <SceneAction plate={ready ? 'gift' : 'deer'} onClick={e => { if (e.detail < 2) primaryAction(); }}>
        {ready ? '领走美草鹿' : '挑战美草鹿'}
      </SceneAction>
      {claimed && <strong className="grove-seal">已领</strong>}
      <button
        type="button"
        className="grove-book"
        data-ny27-dot={onOpenNewYearModal ? 'true' : undefined}
        onClick={() => setPanel('album')}
      >
        <Art path="./assets/v3-scenes/album.webp" />切换活动
      </button>
      <div className="sc-tools">
        <Badge icon="./assets/ui/icon_guide.png" onClick={rules}>玩法</Badge>
        <Badge icon="./assets/v2/overworld/icon_stamp_reward.png" onClick={() => setPanel('stamps')}>邮票削弱</Badge>
      </div>
    </div>
  </Scene>;
}
