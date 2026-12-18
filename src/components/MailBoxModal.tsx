import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MailMessage } from '../data/types.ts';
import type { ServerPlayerMail } from '../engine/api.ts';
import type { V3ModalBaseProps, V3PickupToastFn } from './V3DailyModals.tsx';
import { ITEMS } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import { ensureV3State } from '../engine/save.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { V2EmptyState, V2GameButton, V2ModalFrame } from '../v2/kit/V2SurfaceKit.tsx';
import '../styles/adventure-panels.css';

export interface MailBoxModalProps extends V3ModalBaseProps {
  onPickupToast?: V3PickupToastFn;
  serverMails?: ServerPlayerMail[];
  onReadServerMail?: (mail: ServerPlayerMail) => void | Promise<void>;
  onClaimServerMail?: (mail: ServerPlayerMail) => Promise<boolean> | boolean;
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

export const MailBoxModal: React.FC<MailBoxModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onPickupToast,
  serverMails = [],
  onReadServerMail,
  onClaimServerMail,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const serverRefKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const m of serverMails) {
      if (m.refKey) keys.add(m.refKey);
    }
    return keys;
  }, [serverMails]);
  const localMails = useMemo(
    () => hydrated.v3.mailbox.filter((m) => !isLocalMailSupersededByServer(m, serverRefKeys)),
    [hydrated.v3.mailbox, serverRefKeys],
  );

  const pickDefaultKey = (srv: ServerPlayerMail[], loc: MailMessage[]): string => {
    const urgentSrv = srv.find((m) => !m.readAt || isServerMailUnclaimed(m));
    if (urgentSrv) return `srv:${urgentSrv.id}`;
    if (srv[0]) return `srv:${srv[0].id}`;
    const unreadLoc = loc.find((m) => !m.read);
    if (unreadLoc) return `loc:${unreadLoc.id}`;
    if (loc[0]) return `loc:${loc[0].id}`;
    return '';
  };

  const [selectedKey, setSelectedKey] = useState<string>(() => pickDefaultKey(serverMails, localMails));
  const [claimingServerId, setClaimingServerId] = useState<number | null>(null);
  const [claimingAll, setClaimingAll] = useState(false);
  const manualSelectRef = useRef(false);

  // If official server mails hydrate asynchronously after modal open, focus the newest unread/unclaimed one
  useEffect(() => {
    if (manualSelectRef.current) return;
    const urgentSrv = serverMails.find((m) => !m.readAt || isServerMailUnclaimed(m));
    if (urgentSrv) {
      setSelectedKey(`srv:${urgentSrv.id}`);
      return;
    }
    if (!selectedKey && (serverMails.length > 0 || localMails.length > 0)) {
      setSelectedKey(pickDefaultKey(serverMails, localMails));
    }
  }, [serverMails, localMails, selectedKey]);

  const currentServerMail: ServerPlayerMail | null = useMemo(() => {
    if (selectedKey.startsWith('srv:')) {
      const id = Number(selectedKey.slice(4));
      const found = serverMails.find((m) => m.id === id);
      if (found) return found;
    }
    if (!selectedKey.startsWith('loc:') && serverMails[0]) {
      return serverMails[0];
    }
    return null;
  }, [selectedKey, serverMails]);

  const currentLocalMail: MailMessage | null = useMemo(() => {
    if (currentServerMail) return null;
    if (selectedKey.startsWith('loc:')) {
      const id = selectedKey.slice(4);
      const found = localMails.find((m) => m.id === id);
      if (found) return found;
    }
    return localMails[0] ?? null;
  }, [currentServerMail, selectedKey, localMails]);

  // Automatically mark an official server mail as read when viewed
  useEffect(() => {
    if (!currentServerMail || currentServerMail.readAt) return;
    void onReadServerMail?.(currentServerMail);
  }, [currentServerMail, onReadServerMail]);

  const totalMailCount = serverMails.length + localMails.length;
  const unreadServerCount = serverMails.filter((m) => !m.readAt || isServerMailUnclaimed(m)).length;
  const unreadLocalCount = localMails.filter((m) => !m.read).length;
  const unreadCount = unreadServerCount + unreadLocalCount;

  const unclaimedServerMails = serverMails.filter(isServerMailUnclaimed);
  const unclaimedLocalCount = localMails.filter(
    (m) => !m.rewardClaimed && ((m.rewardPearls ?? 0) > 0 || Boolean(m.itemIcon)),
  ).length;
  const unclaimedCount = unclaimedServerMails.length + unclaimedLocalCount;

  const markLocalRead = (id: string) => {
    const target = localMails.find((m) => m.id === id);
    if (!target || target.read) return;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          mailbox: h.v3.mailbox.map((m) => (m.id === id ? { ...m, read: true } : m)),
        },
      };
    });
  };

  const handleClaimLocalMail = (mail: MailMessage) => {
    if (mail.rewardClaimed) return;
    const pearls = mail.rewardPearls ?? 0;
    const itemId = mail.itemIcon && ITEMS[mail.itemIcon] ? mail.itemIcon : undefined;
    if (pearls <= 0 && !itemId) return;

    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const found = h.v3.mailbox.find((m) => m.id === mail.id);
      if (!found || found.rewardClaimed) return prev;
      return {
        ...h,
        pearls: h.pearls + pearls,
        items: itemId ? { ...h.items, [itemId]: (h.items[itemId] ?? 0) + 1 } : h.items,
        v3: {
          ...h.v3,
          mailbox: h.v3.mailbox.map((m) => (m.id === mail.id ? { ...m, read: true, rewardClaimed: true } : m)),
        },
      };
    });
    audio.playSfx('pickupSweep');
    const parts: string[] = [];
    if (pearls > 0) parts.push(`${pearls.toLocaleString()} 珍珠`);
    if (itemId) parts.push(`${ITEMS[itemId].name} ×1`);
    onPickupToast?.({
      itemId,
      itemName: itemId ? ITEMS[itemId].name : '邮件珍珠',
      message: `已领取邮件附件：${parts.join(' + ')}！`,
    });
    onToast(`领取附件成功！获得 ${parts.join(' + ')}！`);
  };

  const handleClaimServerMailClick = async (mail: ServerPlayerMail) => {
    if (!onClaimServerMail || claimingServerId !== null || !isServerMailUnclaimed(mail)) return;
    setClaimingServerId(mail.id);
    try {
      await onClaimServerMail(mail);
    } finally {
      setClaimingServerId((cur) => (cur === mail.id ? null : cur));
    }
  };

  const handleClaimAll = async () => {
    if (unclaimedCount === 0 || claimingAll) return;
    setClaimingAll(true);
    try {
      if (unclaimedLocalCount > 0) {
        // Compute claimed pearls & itemized rewards synchronously from current state
        // (never depend on React 18 batched state updater executing before onToast!)
        let claimedPearls = 0;
        const claimedItemMap: Record<string, number> = {};
        for (const m of hydrated.v3.mailbox) {
          if (isLocalMailSupersededByServer(m, serverRefKeys) || m.rewardClaimed) continue;
          const mp = m.rewardPearls ?? 0;
          if (mp > 0) claimedPearls += mp;
          if (m.itemIcon && ITEMS[m.itemIcon]) {
            claimedItemMap[m.itemIcon] = (claimedItemMap[m.itemIcon] ?? 0) + 1;
          }
        }

        onUpdateSave((prev) => {
          const h = ensureV3State(prev);
          const nextItems = { ...h.items };
          let p = 0;
          const nextMails = h.v3.mailbox.map((m) => {
            if (isLocalMailSupersededByServer(m, serverRefKeys)) return m;
            if (m.rewardClaimed) return { ...m, read: true };
            const mp = m.rewardPearls ?? 0;
            const mi = m.itemIcon && ITEMS[m.itemIcon] ? m.itemIcon : undefined;
            if (mp > 0) p += mp;
            if (mi) {
              nextItems[mi] = (nextItems[mi] ?? 0) + 1;
            }
            return { ...m, read: true, rewardClaimed: true };
          });
          return {
            ...h,
            pearls: h.pearls + p,
            items: nextItems,
            v3: { ...h.v3, mailbox: nextMails },
          };
        });
        audio.playSfx('pickupSweep');
        if (unclaimedServerMails.length === 0) {
          const parts: string[] = [];
          if (claimedPearls > 0) parts.push(`+${claimedPearls.toLocaleString()} 珍珠`);
          for (const [itemId, qty] of Object.entries(claimedItemMap)) {
            parts.push(`${ITEMS[itemId]?.name ?? itemId} ×${qty}`);
          }
          onToast(
            parts.length > 0 ? `一键领取完成！获得 ${parts.join('、')}！` : '一键领取完成！所有邮件已阅读！',
          );
        }
      }
      if (onClaimServerMail && unclaimedServerMails.length > 0) {
        for (const srvMail of unclaimedServerMails) {
          await onClaimServerMail(srvMail);
        }
      }
    } finally {
      setClaimingAll(false);
    }
  };

  const busy = claimingAll || claimingServerId !== null;
  const letter = currentServerMail ?? currentLocalMail;
  const item = currentLocalMail?.itemIcon && ITEMS[currentLocalMail.itemIcon];
  const rewards = [
    letter?.rewardPearls ? `${letter.rewardPearls.toLocaleString()} 珍珠` : '',
    currentServerMail?.rewardStamps ? `${currentServerMail.rewardStamps} 邮票` : '',
    currentServerMail?.rewardVouchers ? `${currentServerMail.rewardVouchers} 重置券` : '',
    item ? `${item.name} ×1` : '',
  ].filter(Boolean);

  return (
    <V2ModalFrame modalId="mailbox" heading="精灵邮箱" width={958} height={548} onClose={onClose}>
      {!letter ? (
        <V2EmptyState
          heading="还没有来信"
          hint="去挑战道馆或传说精灵吧！"
          icon="./assets/v2/overworld/mini_mail.png"
        />
      ) : (
        <div className="isle-split">
          <div className="isle-stack">
            <strong>
              待处理 {unreadCount} / 共 {totalMailCount} 封
            </strong>
            <div className="isle-list" aria-label="收到的信件">
              {serverMails.map((mail) => (
                <button
                  key={mail.id}
                  type="button"
                  className="isle-tile"
                  aria-pressed={currentServerMail?.id === mail.id}
                  onClick={() => {
                    audio.playSfx('click');
                    manualSelectRef.current = true;
                    setSelectedKey(`srv:${mail.id}`);
                  }}
                >
                  <strong>{mail.title}</strong>
                  <small>
                    {getServerMailBadgeLabel(mail.kind)} · {formatServerMailDate(mail.createdAt).slice(0, 10)}
                    {isServerMailUnclaimed(mail)
                      ? ' · 待领取'
                      : mail.claimedAt
                        ? ' · 已领取'
                        : !mail.readAt && ' · 未读'}
                  </small>
                </button>
              ))}
              {localMails.map((mail) => (
                <button
                  key={mail.id}
                  type="button"
                  className="isle-tile"
                  aria-pressed={currentLocalMail?.id === mail.id}
                  onClick={() => {
                    audio.playSfx('click');
                    manualSelectRef.current = true;
                    setSelectedKey(`loc:${mail.id}`);
                    markLocalRead(mail.id);
                  }}
                >
                  <strong>{mail.title}</strong>
                  <small>
                    {mail.date}
                    {!mail.read && ' · 未读'}
                    {mail.rewardClaimed ? ' · 已领取' : mail.itemIcon || mail.rewardPearls ? ' · 含附件' : ''}
                  </small>
                </button>
              ))}
            </div>
            {unclaimedCount > 0 && (
              <V2GameButton tone="wood" disabled={busy} onClick={() => void handleClaimAll()}>
                {claimingAll ? '领取中…' : `一键领附件 (${unclaimedCount})`}
              </V2GameButton>
            )}
          </div>
          <article className="isle-sheet isle-stack">
            <div className="isle-scroll" key={selectedKey}>
              <img
                className="isle-stamp"
                src={assetUrl('./assets/v2/overworld/mini_mail.png')}
                alt=""
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              />
              <h3>{letter.title}</h3>
              <small>
                {currentServerMail
                  ? `${currentServerMail.sender} · ${formatServerMailDate(currentServerMail.createdAt)}`
                  : `趣丸岛精灵协会 · ${currentLocalMail?.date}`}
              </small>
              <p className="isle-letter">{letter.body}</p>
            </div>
            {rewards.length > 0 && (
              <div className="isle-row">
                <strong className="isle-rewards">
                  {letter.rewardPearls ? (
                    <img
                      alt=""
                      src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                    />
                  ) : null}
                  {rewards.join(' · ')}
                </strong>
                {currentServerMail ? (
                  currentServerMail.claimedAt ? (
                    <b>已领取</b>
                  ) : (
                    <V2GameButton
                      disabled={busy || !onClaimServerMail}
                      onClick={() => void handleClaimServerMailClick(currentServerMail)}
                    >
                      {busy ? '领取中…' : currentServerMail.kind === 'feedback_thanks' ? '领取谢礼' : '领取贺礼'}
                    </V2GameButton>
                  )
                ) : (
                  currentLocalMail &&
                  (currentLocalMail.rewardClaimed ? (
                    <b>已领取附件</b>
                  ) : (
                    <V2GameButton disabled={busy} onClick={() => handleClaimLocalMail(currentLocalMail)}>
                      领取附件
                    </V2GameButton>
                  ))
                )}
              </div>
            )}
          </article>
        </div>
      )}
    </V2ModalFrame>
  );
};
