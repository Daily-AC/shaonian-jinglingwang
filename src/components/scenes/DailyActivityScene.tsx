import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import type { DailyActivityChestDef, DailyActivityTaskDef } from '../../data/types.ts';
import { ITEMS } from '../../data/world.ts';
import { Art, Scene } from './Scene.tsx';
import './DailyActivityScene.css';

export interface DailySignProps {
  quota?: ReactNode;
  busy: boolean;
  signedToday: boolean;
  signing: boolean;
  signBlocked: boolean;
  onSign: () => Promise<void>;
  onClose: () => void;
  onSwitch: () => void;
}

type Chest = DailyActivityChestDef & {
  shells: number;
  honor: number;
  ready: boolean;
  claimed: boolean;
  claiming: boolean;
};
type Task = DailyActivityTaskDef & { done: boolean; signIn: boolean };

export interface DailyActivityProps extends DailySignProps {
  score: number;
  chests: readonly Chest[];
  tasks: readonly Task[];
  chestBlocked?: string;
  onClaimChest: (threshold: number) => Promise<void>;
  onTask: (id: string) => void;
}

const art = (name: string) => `./assets/v3-scenes/b3-activity-${name}.webp`;
const pawprints = [[233,400,132], [261,417,111], [274,449,126], [300,462,122], [646,459,35]];

export function Glints({ points }: { points: number[][] }) {
  return points.map(([x, y, size]) => (
    <Sparkle key={x} className="sc-glint diary-glint" aria-hidden strokeWidth={1.5}
      style={{ left: x + '%', top: y + '%', width: size + '%' }} />
  ));
}

export function DiaryButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className="diary-button" {...props}>
    <Art path="./assets/v3-scenes/b2-cal-teal.webp" />{children}
  </button>;
}

export function DiaryBook({ title, open }: { title: string; open: () => void }) {
  return <button type="button" className="diary-book" aria-haspopup="dialog" onClick={open}>
    <Art path={art('book')} />{title}
  </button>;
}

function ChestArt({ chest }: { chest: Chest }) {
  const { claimed, ready, threshold, items } = chest;
  const image = claimed ? 'empty' : ready ? 'glowing' : threshold === 100 ? 'crown' : 'locked';
  const reward = items?.[0];
  return <>
    <Art path={art(image)} className="trail-box" />
    {ready && <>
      <span className="trail-light" />
      <Art path="./assets/v2/overworld/icon_pearl_reward.png" className="trail-pearl" />
      {reward && <Art path={ITEMS[reward.itemId].iconPath!} className="trail-item" />}
      <Art path={art(image)} className="trail-rim" />
      <span className="trail-flare" />
      <Glints points={[[7.6,40.4,6.3], [22.5,30,4.3], [60,32.6,4.3], [91.4,37.8,7], [79.5,49.6,2.6], [74.5,2.6,6]]} />
    </>}
    {!claimed && !ready && <Glints points={[[84,15,4.8], [16,32,3.8]]} />}
    <span className="trail-medal"><Art path={art('medal')} />{threshold}</span>
  </>;
}

function ChestPreview({ chest, score }: { chest: Chest; score: number }) {
  return <div className="trail-preview">
    <strong>活跃度达到 {chest.threshold} 可领，还差 {chest.threshold - score} 点</strong>
    <p>珍珠 ×{chest.pearls.toLocaleString()}　邮票 ×{chest.stamps}</p>
    <p>声望 +{chest.reputation}　贝壳 +{chest.shells}　荣誉 +{chest.honor}</p>
    {chest.items?.map(({ itemId, count }) => <p key={itemId}>
      <Art path={ITEMS[itemId].iconPath!} />{ITEMS[itemId].name} ×{count}
    </p>)}
  </div>;
}

export function DailyActivityScene({
  score, chests, tasks, quota, busy, signing, signBlocked, chestBlocked, onSign, onClaimChest,
  onTask, onSwitch, onClose,
}: DailyActivityProps) {
  const [panel, setPanel] = useState<number | 'tasks'>();
  const preview = chests.find(c => c.threshold === panel && !c.ready && !c.claimed);
  const pending = tasks.filter(t => !t.done);
  const recommended = pending.find(t => t.signIn) ?? pending.find(t => t.id === 'act_battle') ?? pending[0];
  const primary = (task: Task) => <DiaryButton
    disabled={busy || (task.signIn && signBlocked)}
    aria-description={task.description}
    onClick={e => {
      if (e.detail > 1) return;
      if (task.signIn) void onSign();
      else onTask(task.id);
    }}>
    {task.signIn ? signing ? '签到中…' : '立即签到' : '前往'}
  </DiaryButton>;
  const drawer = panel === 'tasks' ? {
    title: `全部任务（${tasks.length}项）`,
    content: <>
      <div className="trail-tasks" aria-label="今日任务">
        {tasks.map(task => <div key={task.id} data-task={task.id}>
          <strong>{task.title}</strong><span>+{task.points}</span><span>{task.done ? '1/1' : '0/1'}</span>
          {task.done ? <b>已完成</b> : primary(task)}
        </div>)}
      </div>
      <DiaryButton onClick={onSwitch}>荣誉 VIP</DiaryButton>
    </>,
  } : preview && { title: preview.label, content: <ChestPreview chest={preview} score={score} /> };

  return <Scene id="daily_activity" title="每日活跃度" background="b3-activity-bg" onClose={onClose}
    panel={drawer && { ...drawer, close: () => setPanel(undefined) }}>
    <div className="diary-stage trail-island">
      <h2 aria-live="polite"><Art path="./assets/v3-scenes/b2-manor-ribbon.webp" />今日活跃度 {score}</h2>
      <DiaryBook title={`全部任务（${tasks.length}项）`} open={() => setPanel('tasks')} />
      {pawprints.map(([x,y,angle]) => <span className="trail-paw" key={x}
        style={{ left: x / 12.8 + '%', top: y / 7.2 + '%', rotate: angle + 'deg' }}>
        <Art path={art('paw')} />
      </span>)}
      {chests.map(chest => {
        const { threshold, claimed, ready, claiming } = chest;
        const status = claiming ? '领取中…' : ready && chestBlocked;
        return <button type="button" key={threshold} className="trail-chest" data-chest={threshold}
          data-ready={ready} data-claimed={claimed} aria-busy={claiming}
          aria-label={`${threshold} 点宝箱，${claimed ? '已领取' : ready ? status || '领取宝箱' : '查看奖励'}`}
          disabled={claimed || (ready && (busy || !!chestBlocked))}
          onClick={e => {
            if (e.detail > 1) return;
            if (ready) void onClaimChest(threshold);
            else setPanel(threshold);
          }}>
          <ChestArt chest={chest} />
          {status && <span className="trail-status">{status}</span>}
        </button>;
      })}
      <div className="trail-post">
        <Art path={art('post')} />
        <strong>今日推荐行动</strong>
        <span>{recommended
          ? `${recommended.id === 'act_battle' ? '赢 1 场精灵对战' : recommended.title} +${recommended.points}`
          : '今日任务全部完成'}</span>
        {recommended ? primary(recommended) : <DiaryButton onClick={onSwitch}>荣誉 VIP</DiaryButton>}
      </div>
      {quota}
    </div>
  </Scene>;
}
