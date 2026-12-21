import { useState } from 'react';
import type { HonorVipTierDef } from '../../data/types.ts';
import { DiaryBook, DiaryButton, Glints, type DailySignProps } from './DailyActivityScene.tsx';
import { Art, Scene } from './Scene.tsx';
import './HonorVipScene.css';

export interface HonorVipProps extends DailySignProps {
  onCopyId?: () => void;
  copiedId: boolean;
  vip: {
    level: number;
    points: number;
    tiers: readonly HonorVipTierDef[];
  };
}

const art = (name: string) => `./assets/v3-scenes/b3-vip-${name}.webp`;

function HonorGauge({ progress }: { progress: number }) {
  // The painted gauge is half full. Mirror just the inner glass between its
  // midpoint and the live fill edge, leaving the gold frame and gems untouched.
  const edge = 92 - progress * 84;
  return <span className="honor-gauge" role="progressbar" aria-label="本阶荣誉进度"
    aria-valuenow={Math.round(progress * 100)}>
    <Art path={art('gauge')} />
    <span style={{ clipPath: `inset(35% ${Math.min(50, 100 - edge)}% 27% ${Math.min(50, edge)}%)` }}>
      <Art path={art('gauge')} />
    </span>
  </span>;
}

function PerkBook({ vip: { level, points, tiers }, onSwitch, onCopyId, copiedId }:
  Pick<HonorVipProps, 'vip' | 'onSwitch' | 'onCopyId' | 'copiedId'>) {
  const [selected, setSelected] = useState(Math.max(level, 1));
  const tier = tiers.find(t => t.level === selected)!;
  return <>
    <div className="honor-pages">
      <strong>当前 VIP {level} · {points} 点荣誉</strong>
      <div role="group" aria-label="查看荣誉等级">
        {tiers.map(t => <button type="button" key={t.level}
          aria-pressed={t.level === selected} aria-current={t.level === level}
          onClick={() => setSelected(t.level)}>
          <b>VIP {t.level}</b>
          <span>{t.level === level ? '当前' : t.level < level ? '已获' : '预览'}</span>
        </button>)}
      </div>
      <section aria-live="polite">
        <h3>{selected === level ? '当前' : selected > level ? '预览' : '已获'} · {tier.title} · {tier.requiredPoints} 点</h3>
        {tier.perks.map(perk => <p key={perk}>{perk}</p>)}
      </section>
    </div>
    <div className="honor-links">
      {onCopyId && <button type="button" className="honor-copy" onClick={onCopyId}>{copiedId ? '已复制' : '复制趣丸号'}</button>}
      <DiaryButton onClick={onSwitch}>每日活跃度</DiaryButton>
    </div>
  </>;
}

export function HonorVipScene({
  vip, quota, busy, signing, signedToday, signBlocked, onClose, onSign, onSwitch, onCopyId, copiedId,
}: HonorVipProps) {
  const [open, setOpen] = useState(false);
  const { level, points, tiers } = vip;
  const current = tiers.find(t => t.level === level);
  const next = tiers.find(t => t.level === level + 1);
  const floor = current?.requiredPoints ?? 0;
  const progress = next ? Math.min(1, Math.max(0, (points - floor) / (next.requiredPoints - floor))) : 1;
  const target = next ?? current!;
  const post = target.level >= 3;
  const status = signing ? '打卡中…' : signedToday ? '今日已打卡' : '每日荣誉打卡';
  return <Scene id="daily_activity" title="荣誉 VIP" background="b3-vip-bg" onClose={onClose}
    panel={open ? {
      title: '全部特权',
      close: () => setOpen(false),
      content: <PerkBook vip={vip} onSwitch={onSwitch} onCopyId={onCopyId} copiedId={copiedId} />,
    } : undefined}>
    <div className="diary-stage honor-case">
      <h2>荣誉 VIP</h2>
      <DiaryBook title="全部特权" open={() => setOpen(true)} />
      <div className="honor-medal">
        <Art path={art('honor')} />
        <strong>VIP {level}</strong>
        <Glints points={[[13.6,23,4.6], [81.5,11.3,5.2], [88.7,43.6,7.2], [12.6,53.1,3.9], [35.9,31,3.3]]} />
      </div>
      <div className="honor-ring" aria-live="polite">
        <strong>{next ? `VIP ${next.level}` : '最高荣耀'}</strong>
        <HonorGauge progress={progress} />
        <span>{next ? `还差 ${Math.max(0, next.requiredPoints - points)} 点荣誉` : `已达满级 · ${points} 点`}</span>
        <div><Art path="./assets/npcs/yellow_duck.png" />温泉经验 ×{target.hotSpringExpMult}</div>
        <div><Art path={post ? './assets/v2/overworld/icon_stamp_reward.png' : './assets/ui/hud_blessing_star.png'} />
          {post ? '签到多 1 张邮票' : `比尔祝福 +${target.billBlessingStages} 级`}</div>
      </div>
      <button type="button" className="honor-press" disabled={busy || signedToday || signBlocked}
        aria-busy={signing} aria-label={status} onClick={e => { if (e.detail <= 1) void onSign(); }}>
        <Art path={art('press')} />
        {signedToday && !signing
          ? <b aria-hidden>今日已打卡</b>
          : <Glints points={[[32,29,4.6], [84,5.5,5.4], [68.6,51,6.8], [7.1,77.5,4.3], [95.4,87,4.3]]} />}
        <span><Art path={art('red')} />{status}</span>
      </button>
      {quota}
    </div>
  </Scene>;
}
