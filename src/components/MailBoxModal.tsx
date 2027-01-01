import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MailMessage } from '../data/types.ts';
import type { NewYearNianshouStatusResponse } from '../../shared/newYearNianshou.ts';
import type { ClaimServerMailResponse, ServerPlayerMail } from '../engine/api.ts';
import type { V3ModalBaseProps } from './V3DailyModals.tsx';
import { ITEMS } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import { ensureV3State } from '../engine/save.ts';
import { ChevronRight, CircleHelp, Package, Sparkle } from 'lucide-react';
import { Art, Scene, SceneAction } from './scenes/Scene.tsx';
import './scenes/MailDesk.css';

export interface MailBoxModalProps extends V3ModalBaseProps {
  serverMails?: ServerPlayerMail[];
  onReadServerMail?: (mail: ServerPlayerMail) => void | Promise<void>;
  onClaimServerMail?: (mail: ServerPlayerMail) => Promise<ClaimServerMailResponse['granted'] | null>;
  newYearEvent?: NewYearNianshouStatusResponse | null;
  tutorialStep?: number;
  onOpenNewYearModal?: () => void;
}

function hasServerMailReward(mail: ServerPlayerMail): boolean {
  return mail.rewardPearls > 0 || mail.rewardStamps > 0 || mail.rewardVouchers > 0;
}

function isServerMailUnclaimed(mail: ServerPlayerMail): boolean {
  return !mail.claimedAt && hasServerMailReward(mail);
}

function formatServerMailDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) {
    return iso.slice(0, 10);
  }
  const d = new Date(parsed);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function isLocalMailSupersededByServer(localMail: MailMessage, serverRefKeys: ReadonlySet<string>): boolean {
  if (serverRefKeys.size === 0) return false;
  if (localMail.id === 'mail_welcome_yuanshen' && serverRefKeys.has('welcome_yuanshen')) {
    return true;
  }
  if (localMail.id.startsWith('mail_legend_meicaolu_') && serverRefKeys.has('legend_clear_meicaolu')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_3_') && serverRefKeys.has('weather_wins_3')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_6_') && serverRefKeys.has('weather_wins_6')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_9_') && serverRefKeys.has('weather_wins_9')) {
    return true;
  }
  return false;
}

function getServerMailBadgeLabel(kind: string): string {
  if (kind === 'feedback_thanks') return '反馈谢礼';
  if (kind === 'welcome') return '启程贺信';
  if (kind === 'milestone') return '里程碑贺礼';
  return '官方回信';
}

interface Reward {
  name: string;
  count: number;
  icon?: string;
  pearls?: boolean;
}

function localItem(id?: string) {
  return id && Object.prototype.hasOwnProperty.call(ITEMS, id) ? ITEMS[id] : undefined;
}

function rewardsFor(mail: MailMessage | ServerPlayerMail): Reward[] {
  const rewards: Reward[] = [];
  if (mail.rewardPearls && mail.rewardPearls > 0) {
    rewards.push({ name: '珍珠', count: mail.rewardPearls, pearls: true });
  }
  if ('rewardStamps' in mail) {
    if (mail.rewardStamps > 0) rewards.push({ name: '邮票', count: mail.rewardStamps, icon: './assets/v2/overworld/icon_stamp_reward.png' });
    if (mail.rewardVouchers > 0) rewards.push({ name: '重置券', count: mail.rewardVouchers, icon: './assets/items/restore_card.png' });
  } else if (mail.itemIcon) {
    const item = localItem(mail.itemIcon);
    rewards.push({ name: item?.name ?? '未知包裹', count: 1, icon: item?.iconPath });
  }
  return rewards;
}

function RewardTile({ reward }: { reward: Reward }) {
  const label = reward.name + ' ×' + reward.count.toLocaleString();
  return <div className="desk-prize" role="img" title={label} aria-label={label}>
    <div>
      {reward.pearls ? Array.from({ length: 6 }, (_, i) => (
        <Art key={i} path="./assets/v2/overworld/icon_pearl_reward.png" />
      )) : reward.icon ? <Art path={reward.icon} /> : <Package size="86%" color="#93441b" />}
      {!reward.pearls && !reward.icon && <CircleHelp className="desk-parcel-status" aria-hidden />}
      <Sparkle className="sc-glint" aria-hidden size={16} /><Sparkle className="sc-glint" aria-hidden size={12} />
    </div>
    <span><small>{reward.name}</small> ×{reward.count.toLocaleString()}</span>
  </div>;
}

export const MailBoxModal: React.FC<MailBoxModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  serverMails = [],
  onReadServerMail,
  onClaimServerMail,
  newYearEvent = null,
  tutorialStep = 0,
  onOpenNewYearModal,
}) => {
  const showNewYearCard = Boolean(
    newYearEvent &&
      newYearEvent.qualified &&
      !newYearEvent.claimed &&
      newYearEvent.phase !== 'ended',
  );
  const newYearTutorialLocked = tutorialStep < 2;
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const serverKeys = new Set(serverMails.flatMap(m => m.refKey ? [m.refKey] : []));
  const locals = hydrated.v3.mailbox.filter(m => !isLocalMailSupersededByServer(m, serverKeys));
  const letters = [
    ...serverMails.map(mail => ({
      mail, key: 'srv:' + mail.id, pending: isServerMailUnclaimed(mail), read: !!mail.readAt,
      claimed: !!mail.claimedAt, date: formatServerMailDate(mail.createdAt), sender: mail.sender,
      source: getServerMailBadgeLabel(mail.kind),
    })),
    ...locals.map(mail => ({
      mail, key: 'loc:' + mail.id, pending: !mail.rewardClaimed && rewardsFor(mail).length > 0, read: mail.read,
      claimed: !!mail.rewardClaimed, date: mail.date, sender: '趣丸岛精灵协会', source: '岛上来信',
    })),
  ];
  const [selection, setSelection] = useState('');
  const [opened, setOpened] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Freeze the displayed letter through read/claim updates, including late delivery of cloud mail.
  const selected = letters.find(l => l.key === selection) ?? letters.find(l => l.pending || !l.read) ?? letters[0];
  const letter = selected?.mail;
  const rewards = letter ? rewardsFor(letter) : [];
  const pending = letters.filter(l => l.pending &&
    !('itemIcon' in l.mail && l.mail.itemIcon && !localItem(l.mail.itemIcon)));
  const unknown = letter && 'itemIcon' in letter && letter.itemIcon && !localItem(letter.itemIcon);
  const urgent = letters.filter(l => !l.read || l.pending).length;
  useEffect(() => {
    if (!letter) return;
    setSelection(selected.key);
    if ('readAt' in letter) {
      if (!letter.readAt) void onReadServerMail?.(letter);
    } else if (!letter.read) {
      onUpdateSave(prev => {
        const h = ensureV3State(prev);
        const mailbox = h.v3.mailbox.map(m => m.id === letter.id ? { ...m, read: true } : m);
        return { ...h, v3: { ...h.v3, mailbox } };
      });
    }
  }, [letter, selected?.key, onReadServerMail, onUpdateSave]);

  const collect = async (batch: boolean) => {
    if (inFlight.current || !selected) return;
    inFlight.current = true;
    setBusy(true);
    setReceipt('');
    const targets = batch ? pending : [selected];
    const totals = new Map<string, number>();
    const add = (name: string, count: number) => {
      if (count > 0) totals.set(name, (totals.get(name) ?? 0) + count);
    };
    let received = 0;
    try {
      const ids = new Set(targets.filter(l => l.pending).map(l => l.mail.id));
      if (locals.some(mail => ids.has(mail.id))) {
        // App.updateSave runs synchronously against saveRef. Only count changes it accepts.
        onUpdateSave(prev => {
          const h = ensureV3State(prev);
          const items = { ...h.items };
          let pearls = h.pearls;
          const mailbox = h.v3.mailbox.map(m => {
            if (!ids.has(m.id) || m.rewardClaimed || isLocalMailSupersededByServer(m, serverKeys)) return m;
            const item = localItem(m.itemIcon);
            if (m.itemIcon && !item) return m; // Keep unrecognised parcels intact for a future client.
            if (!item && !(m.rewardPearls && m.rewardPearls > 0)) return m;
            if (item) items[item.id] = (items[item.id] ?? 0) + 1;
            pearls += Math.max(0, m.rewardPearls ?? 0);
            for (const reward of rewardsFor(m)) add(reward.name, reward.count);
            received++;
            return { ...m, read: true, rewardClaimed: true };
          });
          return received ? { ...h, items, pearls, v3: { ...h.v3, mailbox } } : prev;
        });
      }
      for (const { mail, pending } of targets) {
        if (!mounted.current) return;
        if (!pending || !('readAt' in mail)) continue;
        const grant = await onClaimServerMail?.(mail);
        if (!grant) continue;
        received++;
        add('珍珠', grant.pearls);
        add('邮票', grant.stamps);
        add('重置券', grant.vouchers);
      }
      if (!mounted.current) return;
      if (received) audio.playSfx('pickupSweep');
      if (batch) {
        const summary = [...totals].map(([name, amount]) => name + ' ×' + amount.toLocaleString()).join('、');
        const failed = targets.length - received;
        setReceipt(`新收下 ${received} 封${failed ? `，${failed} 封未到账` : ''}。${summary}`);
      } else if (!received && 'read' in selected.mail) {
        onToast('附件还没收好，请稍后再试。');
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const close = () => setOpened(false);
  const list = <>
    {showNewYearCard && (
      <div className="desk-ny27-drawer-item" data-testid="mail-ny27-drawer-card">
        <div className="desk-ny27-drawer-head">
          <Art path="./assets/v2/battle/hud_star_gold.png" className="desk-ny27-star" />
          <strong>2027 元旦限定 · 满配神兽年兽</strong>
        </div>
        <p className="desk-ny27-drawer-sub">
          {newYearTutorialLocked
            ? '已为你保留 2027 元旦限定最高配年兽，完成首抓教学后即可一键迎回'
            : '黄金三星 · 满级 100 · 五品异色 · 6×31 全满个体 · 6 优秀护符'}
        </p>
        {!newYearTutorialLocked && onOpenNewYearModal && (
          <button
            type="button"
            className="desk-ny27-drawer-btn"
            onClick={() => {
              audio.playSfx('click');
              close();
              onOpenNewYearModal();
            }}
          >
            <Art path="./assets/ui/ny27_cta_button.png" className="desk-ny27-btn-art" />
            <span className="desk-ny27-btn-label">迎回神兽年兽</span>
          </button>
        )}
      </div>
    )}
    <div className="desk-list" aria-label="收到的信件">
      {letters.map(l => (
        <button key={l.key} type="button" aria-pressed={l.key === selected?.key} onClick={() => {
          setSelection(l.key);
          close();
        }}>
          <strong>{l.mail.title}</strong>
          <small>{l.source} · {'readAt' in l.mail ? l.date.slice(0, 10) : l.date} {l.pending ? '· 待领取' : l.claimed ? '· 已领取' : !l.read && '· 未读'}</small>
        </button>
      ))}
    </div>
    {receipt && <p role="status" className="desk-receipt">{receipt}</p>}
    {pending.length > 0 && <button className="sc-confirm" type="button" disabled={busy} onClick={() => void collect(true)}>
      {busy ? '领取中…' : `一键领附件 (${pending.length})`}
    </button>}
  </>;

  return <Scene id="mailbox" title="精灵邮箱" background="mailDesk" onClose={onClose}
    panel={opened ? { title: `信件 · 共 ${letters.length} 封`, side: 'left', close, content: list } : undefined}>
    {showNewYearCard && (
      <div
        className={`desk-ny27-banner${newYearTutorialLocked ? ' desk-ny27-banner--locked' : ''}`}
        role="region"
        aria-label="2027 元旦限定年兽贺岁礼卡"
        data-testid="mail-ny27-card"
      >
        <div className="desk-ny27-thumb" aria-hidden="true">
          <Art path="./assets/sprites/nianshou_shiny.png" alt="五品异色年兽" />
        </div>
        <div className="desk-ny27-copy">
          <strong className="desk-ny27-title">
            <Art path="./assets/v2/battle/hud_star_gold.png" className="desk-ny27-star" />
            <span>2027 元旦神兽年兽</span>
          </strong>
          <span className="desk-ny27-desc">
            {newYearTutorialLocked
              ? '已为你保留 2027 元旦限定最高配年兽，完成首抓教学后即可一键迎回'
              : '满级 100 · 五品异色 · 6×31 全满个体 · 6 优秀护符 · 携「岁焰神咆」'}
          </span>
        </div>
        {newYearTutorialLocked ? (
          <span className="desk-ny27-lock-tag">
            <span>待完成首抓</span>
          </span>
        ) : (
          onOpenNewYearModal && (
            <button
              type="button"
              className="desk-ny27-cta"
              data-testid="mail-ny27-open-btn"
              onClick={() => {
                audio.playSfx('click');
                onOpenNewYearModal();
              }}
            >
              <Art path="./assets/ui/ny27_cta_button.png" className="desk-ny27-btn-art" />
              <span className="desk-ny27-btn-label">立即迎回</span>
            </button>
          )
        )}
      </div>
    )}
    {!!letters.length && <button className="desk-stack" type="button" aria-label={`信件列表，共 ${letters.length} 封，待处理 ${urgent} 封`}
      onClick={() => setOpened(true)}>
      {[0, 1, 2].map(i => <Art key={i} path="./assets/v2/overworld/mini_mail.png" />)}
      <b>{urgent || letters.length}</b>信件<ChevronRight size={18} />
    </button>}
    <article key={selected?.key} className="desk-letter" data-long={letter && letter.title.length > 12}>
      <h2>{letter?.title ?? '还没有来信'}</h2>
      <p tabIndex={0}>{letter?.body ?? '去挑战道馆或传说精灵吧！'}</p>
      {selected && <footer><small>{selected.date}</small>{selected.sender}</footer>}
    </article>
    {rewards.length > 0 && <div className="desk-tray" key={'tray-' + selected.key}>
      <div className="desk-rewards">{rewards.map(r => <RewardTile key={r.name} reward={r} />)}</div>
      {selected.claimed ? <strong className="desk-seal" role="status">已领取</strong> :
        unknown ? <strong className="desk-unknown" role="status">未知包裹，请更新后领取</strong> :
          <SceneAction plate="gift" disabled={busy || ('readAt' in selected.mail && !onClaimServerMail)}
            onClick={() => void collect(false)}>{busy ? '领取中…' : '开心收下'}</SceneAction>}
    </div>}
  </Scene>;
};
