import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BlessFriendHomeResponse,
  ChatChannel,
  ChatMessagePayload,
  FriendListItem,
  FriendRequestItem,
  FriendVisitSnapshot,
  GlobalLeaderboardResponse,
  HomeVisitLogEntry,
  LeaderboardEntry,
  LeaderboardKind,
  TownMirrorSparRule,
  TrainerPartyPreview,
  TrainerPublicCard,
  VisitFarmPlotPreview,
} from '../../shared/protocol.ts';
import { POKEDEX_LEADERBOARD_TIEBREAK_COPY, validateQuwanId } from '../../shared/protocol.ts';
import { TOWN_MIRROR_SPAR_RULE_COPY, formatLastActiveAgoZh } from '../features/pvp/pvpCopy.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import type { MapId, SaveSlot } from '../data/types.ts';
import { MAPS } from '../data/world.ts';
import {
  fetchFriends,
  fetchFriendVisit,
  fetchGlobalLeaderboards,
  fetchTrainerCard,
  isApiError,
  removeFriendApi,
  respondFriendRequestApi,
  sendFriendRequestApi,
} from '../engine/api.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { CrownStrip, resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { V2EmptyState, V2GameButton, V2ModalFrame, V2PaperCard, V2TabsBar } from '../v2/kit/V2SurfaceKit.tsx';
import { FreePlayCornerBadge } from '../v2/kit/AntiScalpNotice.tsx';
import '../styles/adventure-panels.css';

// ==================== Shared Helpers ====================

function toHeroGender(gender: 'M' | 'F'): 'boy' | 'girl' {
  return gender === 'F' ? 'girl' : 'boy';
}

function getMapDisplayName(mapId: MapId | null | undefined): string {
  if (!mapId) return '趣丸岛';
  return MAPS[mapId]?.name ?? '趣丸岛';
}

function getFriendlyError(err: unknown, fallback: string): string {
  if (isApiError(err) && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function formatVisitTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 10);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `今天 ${hh}:${mm}`;
  }
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${mo}-${da} ${hh}:${mm}`;
}

function formatChatTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const CROP_VISUAL_META: Record<string, { name: string; color: string }> = {
  berry_exp: { name: '经验浆果', color: '#FB7185' },
  pearl_melon: { name: '珍珠甜瓜', color: '#FACC15' },
  iv_peach: { name: '个体蜜桃', color: '#F472B6' },
  shiny_herb: { name: '闪光仙草', color: '#38BDF8' },
};

function padNinePlots(plots: readonly VisitFarmPlotPreview[]): VisitFarmPlotPreview[] {
  const byId = new Map<number, VisitFarmPlotPreview>();
  for (const p of plots) {
    if (p.plotId >= 0 && p.plotId < 9) {
      byId.set(p.plotId, p);
    }
  }
  const out: VisitFarmPlotPreview[] = [];
  for (let i = 0; i < 9; i += 1) {
    out.push(byId.get(i) ?? plots[i] ?? { plotId: i, cropId: null, mature: false });
  }
  return out;
}

const VisitCropIcon: React.FC<{ cropId: string | null; mature: boolean; size?: number }> = ({
  cropId,
  mature,
  size = 34,
}) => {
  if (!cropId) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
        <ellipse cx="20" cy="26" rx="14" ry="7" fill="#8C5728" stroke="#3D1C08" strokeWidth="2" />
        <path
          d="M11 26C15 23.5 25 23.5 29 26"
          fill="none"
          stroke="#5E3310"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  const meta = CROP_VISUAL_META[cropId] ?? { name: '奇妙果实', color: '#FACC15' };
  if (!mature) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
        <path d="M20 34V18" stroke="#15803D" strokeWidth="3.8" strokeLinecap="round" />
        <path d="M20 22C12 20 9 14 11 10C16 10 20 14 20 22Z" fill="#4ADE80" stroke="#1E0B03" strokeWidth="2.1" />
        <path d="M20 20C28 18 31 12 29 8C24 8 20 12 20 20Z" fill="#86EFAC" stroke="#1E0B03" strokeWidth="2.1" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path d="M20 12C24 6 30 6 32 9C28 13 24 14 20 12Z" fill="#22C55E" stroke="#1E0B03" strokeWidth="2" />
      <circle cx="20" cy="24" r="11.5" fill={meta.color} stroke="#1E0B03" strokeWidth="2.6" />
      <circle cx="15.5" cy="19.5" r="2.8" fill="#FFFFFF" opacity="0.82" />
      {cropId === 'shiny_herb' && (
        <polygon points="20,16 22,22 28,24 22,26 20,32 18,26 12,24 18,22" fill="#FFFDE0" />
      )}
    </svg>
  );
};

function Portrait({
  trainer,
  large = false,
}: {
  trainer: Pick<TrainerPublicCard, 'gender' | 'costumeId' | 'nickname'>;
  large?: boolean;
}) {
  return (
    <span className="isle-portrait" data-large={large}>
      {large && (
        <img
          className="isle-platform"
          src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')}
          alt=""
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      )}
      <img
        src={assetUrl(resolveHeroCostumeSprite(toHeroGender(trainer.gender), trainer.costumeId))}
        alt={trainer.nickname}
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />
    </span>
  );
}

const PartySpriteImg: React.FC<{
  speciesId: string;
  isShiny: boolean;
  alt: string;
  className: string;
}> = ({ speciesId, isShiny, alt, className }) => {
  const spriteKey = `${speciesId}:${isShiny ? 's' : 'n'}`;
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const fallbackNormal = fallbackKey === spriteKey;

  const rawPath = fallbackNormal ? getSpriteAssetPath(speciesId, false) : getSpriteAssetPath(speciesId, isShiny);
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, fallbackNormal);

  return (
    <img
      key={`${spriteKey}:${fallbackNormal ? 'f' : 'd'}`}
      src={assetUrl(rawPath)}
      alt={alt}
      draggable={false}
      className={className}
      style={shinyFilter ? { filter: shinyFilter } : undefined}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) {
          return;
        }
        if (isShiny && !fallbackNormal) {
          setFallbackKey(spriteKey);
        }
      }}
    />
  );
};

function PartyPreview({ party }: { party: TrainerPartyPreview[] }) {
  return (
    <div className="isle-partners">
      {Array.from({ length: 6 }, (_, index) => {
        const mon = party[index];
        if (!mon)
          return (
            <div className="isle-tile" key={index}>
              <small>空位</small>
            </div>
          );
        const name = mon.nickname || getSpecies(mon.speciesId).name;
        return (
          <div className="isle-tile" key={index}>
            <PartySpriteImg className="isle-pet" speciesId={mon.speciesId} isShiny={mon.isShiny} alt={name} />
            <b>
              {mon.isShiny && '异色 · '}
              {name}
            </b>
            <small>
              Lv.{mon.level}　
              <CrownStrip
                className="isle-crowns"
                quality={mon.crownGrade}
                isShiny={mon.isShiny}
                size={12}
                showEmpty={false}
              />
            </small>
          </div>
        );
      })}
    </div>
  );
}

// ==================== 1. OnlineTrainerCardModal ====================

export interface OnlineTrainerCardModalProps {
  targetQuwanId: string;
  fallbackNickname?: string;
  isAuthenticated: boolean;
  localSaveFallback?: SaveSlot | null;
  allowTownMirrorSelf?: boolean;
  allowTownMirrorBusy?: boolean;
  onToggleAllowTownMirrorSelf?: () => void;
  onOpenCostume?: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
  onVisitHome: (quwanId: string) => void;
  onChallengeDuel: (quwanId: string, nickname: string) => void;
  onSparOfflineMirror?: (target: { quwanId: string; nickname: string; rule: TownMirrorSparRule }) => void;
  onFriendsChanged?: () => void;
}

function buildLocalSelfTrainerCard(save: SaveSlot): TrainerPublicCard {
  const lead = save.party.find((p) => p.uid === save.followUid) ?? save.party[0] ?? null;
  const highestLevel = save.party.reduce((mx, p) => Math.max(mx, p.level), 1);
  const totalPower = save.party.reduce((sum, p) => sum + p.level * 18 + (p.crownGrade ?? 1) * 24, 0);
  return {
    quwanId: save.quwanId,
    nickname: save.playerName,
    gender: save.gender,
    costumeId: save.equippedCostumeId || 'starter_cap',
    starterId: save.starterId,
    followerSpeciesId: lead ? (lead.displaySpeciesId ?? lead.speciesId) : save.starterId,
    followerShiny: Boolean(lead?.isShiny),
    badgeCount: save.badges.length,
    caughtCount: save.caughtSpecies.length,
    totalPower,
    highestLevel,
    dreamTowerFloor: save.stats?.towerBestFloor ?? 0,
    honorLevel: save.v3?.honorVip.level ?? 0,
    honorPoints: save.honor ?? 0,
    serverName: save.serverName || '0001 源深镇',
    online: true,
    currentMapId: save.mapId,
    friendshipStatus: 'self',
    partyPreview: save.party.slice(0, 6).map((p) => ({
      speciesId: p.displaySpeciesId ?? p.speciesId,
      nickname: p.nickname || getSpecies(p.displaySpeciesId ?? p.speciesId).name,
      level: p.level,
      crownGrade: p.crownGrade ?? 1,
      isShiny: Boolean(p.isShiny),
    })),
  };
}

export const OnlineTrainerCardModal: React.FC<OnlineTrainerCardModalProps> = ({
  targetQuwanId,
  fallbackNickname,
  isAuthenticated,
  localSaveFallback = null,
  allowTownMirrorSelf = true,
  allowTownMirrorBusy = false,
  onToggleAllowTownMirrorSelf,
  onOpenCostume,
  onClose,
  onToast,
  onVisitHome,
  onChallengeDuel,
  onSparOfflineMirror,
  onFriendsChanged,
}) => {
  const localSaveFallbackRef = useRef(localSaveFallback);
  localSaveFallbackRef.current = localSaveFallback;
  const isSelfLocalFallback = Boolean(localSaveFallback && localSaveFallback.quwanId === targetQuwanId);
  const [card, setCard] = useState<TrainerPublicCard | null>(() =>
    !isAuthenticated && isSelfLocalFallback && localSaveFallback
      ? buildLocalSelfTrainerCard(localSaveFallback)
      : null,
  );
  const [loading, setLoading] = useState<boolean>(isAuthenticated);
  const [error, setError] = useState<string | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sparPickerOpen, setSparPickerOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const loadCard = useCallback(async () => {
    const fallbackSave = localSaveFallbackRef.current;
    const canLocalFallback = Boolean(fallbackSave && fallbackSave.quwanId === targetQuwanId);
    if (!isAuthenticated) {
      setLoading(false);
      setCard(canLocalFallback && fallbackSave ? buildLocalSelfTrainerCard(fallbackSave) : null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchTrainerCard(targetQuwanId);
      setCard(res.card);
    } catch (err) {
      if (canLocalFallback && fallbackSave) {
        setCard(buildLocalSelfTrainerCard(fallbackSave));
        setError(null);
      } else {
        setError(getFriendlyError(err, '暂时无法读取这位训练师的名片，请稍后再试～'));
        setCard(null);
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, targetQuwanId]);

  useEffect(() => {
    let cancelled = false;
    const fallbackSave = localSaveFallbackRef.current;
    const canLocalFallback = Boolean(fallbackSave && fallbackSave.quwanId === targetQuwanId);
    if (!isAuthenticated) {
      setLoading(false);
      setCard(canLocalFallback && fallbackSave ? buildLocalSelfTrainerCard(fallbackSave) : null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    fetchTrainerCard(targetQuwanId)
      .then((res) => {
        if (!cancelled) {
          setCard(res.card);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const latestFallback = localSaveFallbackRef.current;
          if (latestFallback && latestFallback.quwanId === targetQuwanId) {
            setCard(buildLocalSelfTrainerCard(latestFallback));
            setError(null);
          } else {
            setError(getFriendlyError(err, '暂时无法读取这位训练师的名片，请稍后再试～'));
            setCard(null);
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, targetQuwanId]);

  useEffect(() => {
    setSparPickerOpen(false);
  }, [targetQuwanId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyId = async (quwanId: string) => {
    audio.playSfx('click');
    const ok = await copyTextToClipboard(quwanId);
    if (ok) {
      setCopied(true);
      onToast(`已复制趣丸号 ${quwanId}`);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } else {
      onToast(`趣丸号：${quwanId}`);
    }
  };

  const handleSendFriend = async () => {
    if (!card || friendBusy) return;
    setFriendBusy(true);
    try {
      const res = await sendFriendRequestApi(card.quwanId);
      const nextStatus = res.status === 'accepted' ? 'friends' : 'pending_out';
      setCard((prev) => (prev ? { ...prev, friendshipStatus: nextStatus } : prev));
      audio.playSfx('heartPop');
      onFriendsChanged?.();
      onToast(
        res.status === 'accepted'
          ? `你和 ${card.nickname} 已经成为好朋友啦！`
          : `已向 ${card.nickname} 发送好友申请！`,
      );
    } catch (err) {
      audio.playSfx('errorBuzz');
      onToast(getFriendlyError(err, '发送好友申请失败，请稍后再试～'));
    } finally {
      setFriendBusy(false);
    }
  };

  const handleAcceptFriend = async () => {
    if (!card || friendBusy) return;
    setFriendBusy(true);
    try {
      await respondFriendRequestApi(card.quwanId, true);
      setCard((prev) => (prev ? { ...prev, friendshipStatus: 'friends' } : prev));
      audio.playSfx('heartPop');
      onFriendsChanged?.();
      onToast(`已同意 ${card.nickname} 的好友申请！`);
    } catch (err) {
      audio.playSfx('errorBuzz');
      onToast(getFriendlyError(err, '操作失败，请稍后再试～'));
    } finally {
      setFriendBusy(false);
    }
  };

  return (
    <V2ModalFrame modalId="trainer_card" heading="训练师名片" width={962} height={578} onClose={onClose}>
      {!isAuthenticated && !card ? (
        <V2EmptyState
          heading={fallbackNickname ? `想认识 ${fallbackNickname} 吗？` : '登录后解锁训练师名片'}
          hint="登录后就能查看伙伴、加好友和发起约战。"
          icon="./assets/v2/overworld/mini_friends.png"
        />
      ) : loading || error || !card ? (
        <V2EmptyState
          heading={loading ? '正在读取名片…' : error || '还没有名片'}
          action={!loading && <V2GameButton onClick={loadCard}>重新加载</V2GameButton>}
        />
      ) : (
        <>
          <div className="isle-split">
            <V2PaperCard
              heading={card.nickname}
              illustration={<Portrait trainer={card} large />}
              meta={[
                card.serverName,
                card.online
                  ? `在线 · ${getMapDisplayName(card.currentMapId)}`
                  : `离线留影 · 上次活跃 ${formatLastActiveAgoZh(card.lastActiveAt)}`,
              ]}
              action={
                <V2GameButton tone="wood" className="isle-compact" onClick={() => handleCopyId(card.quwanId)}>
                  {copied ? '已复制' : `趣丸号 ${card.quwanId}`}
                </V2GameButton>
              }
            />
            <div className="isle-stack">
              <div className="isle-row">
                <strong>战力 {card.totalPower.toLocaleString()}</strong>
                <small>
                  徽章 {card.badgeCount} 枚　图鉴 {card.caughtCount} 只　梦幻之塔 {card.dreamTowerFloor} 层
                </small>
              </div>
              <div className="isle-row">
                <h3>出战伙伴</h3>
                <small>
                  {card.partyPreview.length}/6 · 最高 Lv.{card.highestLevel}
                </small>
              </div>
              <PartyPreview party={card.partyPreview} />
            </div>
          </div>
          <div className="isle-actions">
            {card.friendshipStatus === 'self' ? (
              <>
                {onOpenCostume && <V2GameButton onClick={onOpenCostume}>人物换装</V2GameButton>}
                {isAuthenticated && onToggleAllowTownMirrorSelf && (
                  <V2GameButton
                    tone={allowTownMirrorSelf ? 'gold' : 'wood'}
                    disabled={allowTownMirrorBusy}
                    onClick={() => {
                      audio.playSfx('click');
                      onToggleAllowTownMirrorSelf();
                    }}
                  >
                    {allowTownMirrorBusy
                      ? '更新中…'
                      : `城镇留影巡游：${allowTownMirrorSelf ? '已开启' : '已关闭'}`}
                  </V2GameButton>
                )}
              </>
            ) : !card.online && card.allowTownMirror !== false && onSparOfflineMirror && sparPickerOpen ? (
              <div className="isle-spar-picker" role="group" aria-label="选择留影切磋规则">
                <div className="isle-spar-btns">
                  <V2GameButton
                    tone="gold"
                    onClick={() => {
                      audio.playSfx('turnBanner');
                      setSparPickerOpen(false);
                      onSparOfflineMirror({
                        quwanId: card.quwanId,
                        nickname: card.nickname,
                        rule: 'fair_100',
                      });
                    }}
                  >
                    公平 100 级同步（推荐）
                  </V2GameButton>
                  <V2GameButton
                    tone="wood"
                    onClick={() => {
                      audio.playSfx('turnBanner');
                      setSparPickerOpen(false);
                      onSparOfflineMirror({
                        quwanId: card.quwanId,
                        nickname: card.nickname,
                        rule: 'original',
                      });
                    }}
                  >
                    原等级切磋
                  </V2GameButton>
                  <V2GameButton
                    tone="wood"
                    className="isle-compact"
                    onClick={() => {
                      audio.playSfx('click');
                      setSparPickerOpen(false);
                    }}
                  >
                    取消
                  </V2GameButton>
                </div>
                <p className="isle-spar-note" data-mirror-spar-rule="true">
                  {TOWN_MIRROR_SPAR_RULE_COPY}
                </p>
              </div>
            ) : (
              <>
                {card.friendshipStatus === 'none' && (
                  <V2GameButton disabled={friendBusy} onClick={handleSendFriend}>
                    {friendBusy ? '发送中…' : '加为好友'}
                  </V2GameButton>
                )}
                {card.friendshipStatus === 'pending_out' && <b>已发申请</b>}
                {card.friendshipStatus === 'pending_in' && (
                  <V2GameButton disabled={friendBusy} onClick={handleAcceptFriend}>
                    {friendBusy ? '处理中…' : '同意好友'}
                  </V2GameButton>
                )}
                {card.friendshipStatus === 'friends' && <b>已是好友</b>}
                <V2GameButton tone="wood" onClick={() => onVisitHome(card.quwanId)}>
                  参观小屋
                </V2GameButton>
                {card.online ? (
                  <V2GameButton
                    tone={card.friendshipStatus === 'friends' ? 'gold' : 'wood'}
                    onClick={() => onChallengeDuel(card.quwanId, card.nickname)}
                  >
                    发起约战
                  </V2GameButton>
                ) : card.allowTownMirror === false ? (
                  <V2GameButton tone="wood" disabled>
                    未开放留影切磋
                  </V2GameButton>
                ) : onSparOfflineMirror ? (
                  <V2GameButton
                    tone="gold"
                    onClick={() => {
                      audio.playSfx('click');
                      setSparPickerOpen(true);
                    }}
                  >
                    与留影切磋
                  </V2GameButton>
                ) : (
                  <V2GameButton tone="wood" disabled>
                    发起约战
                  </V2GameButton>
                )}
              </>
            )}
          </div>
        </>
      )}
      <FreePlayCornerBadge placement="trainer-card" testId="free-play-badge-trainer-card" />
    </V2ModalFrame>
  );
};

// ==================== 2. FriendsAndVisitModal ====================

export interface FriendsAndVisitModalProps {
  isAuthenticated: boolean;
  initialTab?: 'friends' | 'requests' | 'visit';
  initialVisitQuwanId?: string | null;
  onClose: () => void;
  onToast: (msg: string) => void;
  onOpenTrainerCard: (quwanId: string) => void;
  onChallengeDuel: (quwanId: string, nickname: string) => void;
  onBlessHome: (quwanId: string, action: 'water_farm' | 'like_home') => Promise<BlessFriendHomeResponse | null>;
  onPendingCountChange?: (incomingCount: number) => void;
}

export const FriendsAndVisitModal: React.FC<FriendsAndVisitModalProps> = ({
  isAuthenticated,
  initialTab = 'friends',
  initialVisitQuwanId = null,
  onClose,
  onToast,
  onOpenTrainerCard,
  onChallengeDuel,
  onBlessHome,
  onPendingCountChange,
}) => {
  const [tab, setTab] = useState<'friends' | 'requests' | 'visit'>(initialVisitQuwanId ? 'visit' : initialTab);
  const [visitQuwanId, setVisitQuwanId] = useState<string | null>(initialVisitQuwanId);

  const [friends, setFriends] = useState<FriendListItem[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [listLoading, setListLoading] = useState<boolean>(isAuthenticated);
  const [listError, setListError] = useState<string | null>(null);

  const [addInput, setAddInput] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyQuwanId, setBusyQuwanId] = useState<string | null>(null);

  const [visitData, setVisitData] = useState<FriendVisitSnapshot | null>(null);
  const [visitLoading, setVisitLoading] = useState(false);
  const [visitError, setVisitError] = useState<string | null>(null);
  const [blessBusy, setBlessBusy] = useState(false);

  useEffect(() => {
    if (initialVisitQuwanId) {
      setVisitQuwanId(initialVisitQuwanId);
      setTab('visit');
    }
  }, [initialVisitQuwanId]);

  const onPendingCountChangeRef = useRef(onPendingCountChange);
  onPendingCountChangeRef.current = onPendingCountChange;
  const friendsFetchInFlightRef = useRef(false);

  const loadFriendsList = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!isAuthenticated) {
        setListLoading(false);
        return;
      }
      if (friendsFetchInFlightRef.current) return;
      friendsFetchInFlightRef.current = true;
      if (!opts?.silent) {
        setListLoading(true);
      }
      setListError(null);
      try {
        const res = await fetchFriends();
        const sorted = [...res.friends].sort((a, b) => {
          if (a.online !== b.online) return a.online ? -1 : 1;
          if (b.totalPower !== a.totalPower) return b.totalPower - a.totalPower;
          return a.nickname.localeCompare(b.nickname, 'zh-CN');
        });
        setFriends(sorted);
        setIncoming(res.incoming);
        setOutgoing(res.outgoing);
        onPendingCountChangeRef.current?.(res.incoming.length);
      } catch (err) {
        setListError(getFriendlyError(err, '读取好友列表失败，请稍后再试～'));
      } finally {
        friendsFetchInFlightRef.current = false;
        setListLoading(false);
      }
    },
    [isAuthenticated],
  );

  const loadVisitHome = useCallback(
    async (targetId: string) => {
      if (!isAuthenticated) return;
      setVisitLoading(true);
      setVisitError(null);
      try {
        const res = await fetchFriendVisit(targetId);
        setVisitData(res.visit);
      } catch (err) {
        setVisitError(getFriendlyError(err, '暂时没找到这位小伙伴的小屋哦～'));
        setVisitData(null);
      } finally {
        setVisitLoading(false);
      }
    },
    [isAuthenticated],
  );

  useEffect(() => {
    void loadFriendsList();
  }, [loadFriendsList]);

  useEffect(() => {
    if (!isAuthenticated || tab !== 'visit' || !visitQuwanId) return;
    let cancelled = false;
    setVisitLoading(true);
    setVisitError(null);
    fetchFriendVisit(visitQuwanId)
      .then((res) => {
        if (!cancelled) {
          setVisitData(res.visit);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setVisitError(getFriendlyError(err, '暂时没找到这位小伙伴的小屋哦～'));
          setVisitData(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setVisitLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, tab, visitQuwanId]);

  const handleAddFriend = async () => {
    const cleaned = addInput.trim();
    const check = validateQuwanId(cleaned);
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      setAddError('请输入 8 位数字趣丸号哦！');
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      const res = await sendFriendRequestApi(check.value);
      setAddInput('');
      audio.playSfx('heartPop');
      onToast(
        res.status === 'accepted'
          ? '你们互相发出了申请，已经成为好朋友啦！'
          : `已向趣丸号 ${check.value} 发送好友申请！`,
      );
      await loadFriendsList({ silent: true });
    } catch (err) {
      audio.playSfx('errorBuzz');
      const msg = getFriendlyError(err, '发送申请失败，请检查趣丸号后再试～');
      setAddError(msg);
      onToast(msg);
    } finally {
      setAddBusy(false);
    }
  };

  const handleRespondRequest = async (reqItem: FriendRequestItem, accept: boolean) => {
    if (busyQuwanId) return;
    setBusyQuwanId(reqItem.quwanId);
    try {
      await respondFriendRequestApi(reqItem.quwanId, accept);
      audio.playSfx(accept ? 'heartPop' : 'click');
      onToast(accept ? `已同意 ${reqItem.nickname} 的好友申请！` : `已婉拒 ${reqItem.nickname} 的好友申请`);
      await loadFriendsList({ silent: true });
    } catch (err) {
      audio.playSfx('errorBuzz');
      onToast(getFriendlyError(err, '处理好友申请失败，请稍后再试～'));
    } finally {
      setBusyQuwanId(null);
    }
  };

  const handleConfirmRemove = async (friend: FriendListItem) => {
    if (busyQuwanId) return;
    setBusyQuwanId(friend.quwanId);
    try {
      await removeFriendApi(friend.quwanId);
      setFriends((prev) => prev.filter((item) => item.quwanId !== friend.quwanId));
      setConfirmRemoveId(null);
      audio.playSfx('click');
      onToast(`已将 ${friend.nickname} 移出好友列表`);
    } catch (err) {
      audio.playSfx('errorBuzz');
      onToast(getFriendlyError(err, '移除好友失败，请稍后再试～'));
    } finally {
      setBusyQuwanId(null);
    }
  };

  const handleOpenVisit = (quwanId: string) => {
    audio.playSfx('click');
    setVisitQuwanId(quwanId);
    setTab('visit');
  };

  const handleBless = async (action: 'water_farm' | 'like_home') => {
    if (!visitQuwanId || blessBusy || !visitData) return;
    setBlessBusy(true);
    try {
      const res = await onBlessHome(visitQuwanId, action);
      if (!res) return;
      setVisitData((prev) => {
        if (!prev) return prev;
        const exists = prev.visitorLogs.some((l) => l.id === res.log.id);
        const nextLogs: HomeVisitLogEntry[] = exists
          ? prev.visitorLogs
          : [res.log, ...prev.visitorLogs].slice(0, 20);
        return {
          ...prev,
          alreadyBlessedToday: true,
          visitorLogs: nextLogs,
        };
      });
      audio.playSfx('pickupSweep');
      if (res.newlyBlessed) {
        onToast(
          action === 'water_farm'
            ? `帮菜地浇水成功！获得 +${res.rewardPearls} 珍珠！`
            : `点赞小屋成功！获得 +${res.rewardPearls} 珍珠！`,
        );
      } else {
        onToast('今日已送出祝福，明日再来串门吧！');
      }
    } catch (err) {
      audio.playSfx('errorBuzz');
      onToast(getFriendlyError(err, '送出祝福失败，请稍后再试～'));
    } finally {
      setBlessBusy(false);
    }
  };

  const visitPlots = useMemo(() => (visitData ? padNinePlots(visitData.farmPlots) : []), [visitData]);
  const maturePlotCount = useMemo(() => visitPlots.filter((p) => p.cropId && p.mature).length, [visitPlots]);
  const plantedPlotCount = useMemo(() => visitPlots.filter((p) => Boolean(p.cropId)).length, [visitPlots]);

  const [selectedFriend, setSelectedFriend] = useState<string | null>(null);
  const friend = friends.find((f) => f.quwanId === selectedFriend) ?? friends[0];
  const listScroll = useRef(0);
  const host = visitData?.host;
  const close = () => {
    if (confirmRemoveId) setConfirmRemoveId(null);
    else if (tab === 'visit' && visitQuwanId && !initialVisitQuwanId) setTab('friends');
    else onClose();
  };

  return (
    <V2ModalFrame modalId="friends" heading="好友与串门小屋" width={980} height={596} onClose={close}>
      {!isAuthenticated ? (
        <V2EmptyState
          heading="登录后就能添加好友"
          hint="和小伙伴互相串门、浇水和约战。"
          icon="./assets/v2/overworld/mini_friends.png"
        />
      ) : (
        <div className="isle-stack">
          <div className="isle-row">
            <V2TabsBar
              label="好友与拜访"
              value={tab}
              tabs={[
                { id: 'friends', label: `好友列表 (${friends.length})` },
                { id: 'requests', label: `好友申请 (${incoming.length})` },
                { id: 'visit', label: '串门小屋' },
              ]}
              onChange={(next) => {
                audio.playSfx('cardSnap');
                setTab(next);
                setConfirmRemoveId(null);
              }}
            />
            <V2GameButton
              tone="wood"
              className="isle-compact"
              disabled={listLoading || visitLoading}
              onClick={() => (tab === 'visit' && visitQuwanId ? loadVisitHome(visitQuwanId) : loadFriendsList())}
            >
              刷新
            </V2GameButton>
          </div>
          {tab === 'friends' && (
            <div className="isle-row">
              <input
                type="tel"
                inputMode="numeric"
                maxLength={8}
                value={addInput}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
                  setAddInput(digits);
                  if (addError) setAddError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    void handleAddFriend();
                  }
                }}
                placeholder="输入 8 位趣丸号添加好友"
                aria-label="输入 8 位趣丸号添加好友"
                className="isle-field"
              />
              {addError && <small role="alert">{addError}</small>}
              <V2GameButton
                className="isle-compact"
                tone={friend ? 'wood' : 'gold'}
                disabled={addBusy}
                onClick={handleAddFriend}
              >
                {addBusy ? '发送中…' : '发送申请'}
              </V2GameButton>
            </div>
          )}
          {tab === 'visit' && visitQuwanId ? (
            visitLoading || visitError || !host || !visitData ? (
              <V2EmptyState
                heading={visitLoading ? '正在前往小屋…' : (visitError ?? '暂时没找到小屋')}
                action={
                  <V2GameButton tone="wood" onClick={() => setTab('friends')}>
                    返回好友列表
                  </V2GameButton>
                }
              />
            ) : (
              <div className="isle-stack">
                <div className="isle-row">
                  <Portrait trainer={host} />
                  <div className="isle-stack">
                    <b>
                      {host.nickname} · 趣丸号 {host.quwanId}
                    </b>
                    <small>
                      {host.online ? '在线' : '离线'} · {host.badgeCount} 枚徽章 · 战力{' '}
                      {host.totalPower.toLocaleString()}
                    </small>
                  </div>
                  <V2GameButton
                    tone="wood"
                    className="isle-compact"
                    onClick={() => onOpenTrainerCard(host.quwanId)}
                  >
                    训练师名片
                  </V2GameButton>
                  <V2GameButton tone="wood" className="isle-compact" onClick={() => setTab('friends')}>
                    返回好友列表
                  </V2GameButton>
                </div>
                <div className="isle-split isle-visit">
                  <div className="isle-stack">
                    <strong>
                      庄园菜地 · {maturePlotCount} 成熟 / {plantedPlotCount} 种植
                    </strong>
                    <div className="isle-partners">
                      {visitPlots.map((plot) => (
                        <div key={plot.plotId} className="isle-tile">
                          <VisitCropIcon cropId={plot.cropId} mature={plot.mature} size={26} />
                          <small>
                            {plot.cropId ? (CROP_VISUAL_META[plot.cropId]?.name ?? '奇妙果实') : '空地'}
                          </small>
                          <small>{!plot.cropId ? '待播种' : plot.mature ? '已成熟' : '生长中'}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="isle-scroll">
                    <details>
                      <summary>访客留言簿 ({visitData.visitorLogs.length})</summary>
                      {visitData.visitorLogs.length === 0 ? (
                        <p>还没有访客足迹。</p>
                      ) : (
                        visitData.visitorLogs.map((log) => (
                          <button
                            type="button"
                            className="isle-tile"
                            key={log.id}
                            onClick={() => onOpenTrainerCard(log.visitorQuwanId)}
                          >
                            {log.visitorNickname} · {log.action === 'water_farm' ? '帮菜地浇了水' : '点赞了小屋'}{' '}
                            · {formatVisitTime(log.createdAt)}
                          </button>
                        ))
                      )}
                    </details>
                    <PartyPreview party={host.partyPreview} />
                  </div>
                </div>
                <div className="isle-actions">
                  {visitData.alreadyBlessedToday ? (
                    <b>今日已送出祝福，明日再来串门吧！</b>
                  ) : (
                    <>
                      <small>每日首次送祝福得 {visitData.blessRewardPearls} 珍珠</small>
                      <V2GameButton disabled={blessBusy} onClick={() => handleBless('water_farm')}>
                        帮菜地浇水
                      </V2GameButton>
                      <V2GameButton tone="wood" disabled={blessBusy} onClick={() => handleBless('like_home')}>
                        点赞小屋
                      </V2GameButton>
                    </>
                  )}
                </div>
              </div>
            )
          ) : listLoading || listError ? (
            <V2EmptyState heading={listLoading ? '正在读取好友…' : listError || '暂时无法读取好友'} />
          ) : tab === 'requests' ? (
            <div className="isle-list">
              {[incoming, outgoing].map((requests, i) => (
                <React.Fragment key={i}>
                  <h3>
                    {i ? '发出的申请' : '收到的申请'} ({requests.length})
                  </h3>
                  {!requests.length && <small>暂时没有申请</small>}
                  {requests.map((r) => (
                    <div className="isle-tile isle-person" key={r.quwanId}>
                      <Portrait trainer={r} />
                      <div className="isle-stack">
                        <b>{r.nickname}</b>
                        <small>
                          趣丸号 {r.quwanId} · {r.badgeCount} 枚徽章
                        </small>
                      </div>
                      {i ? (
                        <small>等待回应</small>
                      ) : (
                        <>
                          <V2GameButton
                            tone="wood"
                            disabled={busyQuwanId === r.quwanId}
                            onClick={() => handleRespondRequest(r, false)}
                          >
                            婉拒
                          </V2GameButton>
                          <V2GameButton
                            disabled={busyQuwanId === r.quwanId}
                            onClick={() => handleRespondRequest(r, true)}
                          >
                            同意
                          </V2GameButton>
                        </>
                      )}
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>
          ) : !friend ? (
            <V2EmptyState
              heading="还没有好友"
              icon="./assets/v2/overworld/mini_friends.png"
              hint="在城镇点训练师名片，或输入 8 位趣丸号添加好友。"
              action={
                tab === 'visit' && <V2GameButton onClick={() => setTab('friends')}>去添加好友</V2GameButton>
              }
            />
          ) : (
            <div className="isle-split">
              <div
                className="isle-list"
                ref={(el) => {
                  if (el) el.scrollTop = listScroll.current;
                }}
                onScroll={(e) => {
                  listScroll.current = e.currentTarget.scrollTop;
                }}
              >
                {friends.map((f) => (
                  <button
                    key={f.quwanId}
                    type="button"
                    className="isle-tile isle-person"
                    aria-pressed={friend === f}
                    onClick={() => {
                      setSelectedFriend(f.quwanId);
                      setConfirmRemoveId(null);
                    }}
                  >
                    <Portrait trainer={f} />
                    <span>
                      <b>{f.nickname}</b>
                      <br />
                      <small>{f.online ? `在线 · ${getMapDisplayName(f.currentMapId)}` : '离线'}</small>
                    </span>
                  </button>
                ))}
              </div>
              <V2PaperCard
                heading={friend.nickname}
                illustration={<Portrait trainer={friend} large />}
                meta={[
                  `趣丸号 ${friend.quwanId} · ${friend.serverName}`,
                  `${friend.badgeCount} 枚徽章 · 战力 ${friend.totalPower.toLocaleString()}`,
                ]}
                action={
                  <div className="isle-actions">
                    {confirmRemoveId === friend.quwanId ? (
                      <>
                        <V2GameButton
                          tone="wood"
                          disabled={!!busyQuwanId}
                          onClick={() => setConfirmRemoveId(null)}
                        >
                          取消
                        </V2GameButton>
                        <V2GameButton
                          tone="coral"
                          disabled={!!busyQuwanId}
                          onClick={() => handleConfirmRemove(friend)}
                        >
                          确认移除
                        </V2GameButton>
                      </>
                    ) : (
                      <>
                        <V2GameButton className="isle-compact" onClick={() => handleOpenVisit(friend.quwanId)}>
                          串门
                        </V2GameButton>
                        <V2GameButton
                          className="isle-compact"
                          tone="wood"
                          disabled={!friend.online}
                          onClick={() => onChallengeDuel(friend.quwanId, friend.nickname)}
                        >
                          约战
                        </V2GameButton>
                        <V2GameButton
                          className="isle-compact"
                          tone="wood"
                          onClick={() => onOpenTrainerCard(friend.quwanId)}
                        >
                          名片
                        </V2GameButton>
                        <V2GameButton
                          className="isle-compact"
                          tone="wood"
                          onClick={() => setConfirmRemoveId(friend.quwanId)}
                        >
                          移除
                        </V2GameButton>
                      </>
                    )}
                  </div>
                }
              />
            </div>
          )}
        </div>
      )}
    </V2ModalFrame>
  );
};

// ==================== 3. GlobalLeaderboardModal ====================

export interface GlobalLeaderboardModalProps {
  isAuthenticated: boolean;
  initialKind?: LeaderboardKind;
  onClose: () => void;
  onToast: (msg: string) => void;
  onOpenTrainerCard: (quwanId: string) => void;
}

const LEADERBOARD_TABS: ReadonlyArray<{
  kind: LeaderboardKind;
  label: string;
  colTitle: string;
}> = [
  { kind: 'power', label: '总战力榜', colTitle: '总战斗力' },
  { kind: 'pokedex', label: '图鉴收集榜', colTitle: '图鉴数量' },
  { kind: 'tower', label: '梦幻之塔榜', colTitle: '最高层数' },
  { kind: 'honor', label: '精灵王荣誉榜', colTitle: '荣誉积分' },
];

function formatLeaderboardScore(kind: LeaderboardKind, entry: LeaderboardEntry): string {
  switch (kind) {
    case 'power':
      return `${entry.score.toLocaleString()} 战力`;
    case 'pokedex':
      return `${entry.score} 只图鉴`;
    case 'tower':
      return `第 ${entry.score} 层`;
    case 'honor':
      return `${entry.score.toLocaleString()} 荣誉`;
  }
}

export const GlobalLeaderboardModal: React.FC<GlobalLeaderboardModalProps> = ({
  isAuthenticated,
  initialKind = 'power',
  onClose,
  onToast,
  onOpenTrainerCard,
}) => {
  const [kind, setKind] = useState<LeaderboardKind>(initialKind);
  const [data, setData] = useState<GlobalLeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchGlobalLeaderboards(kind, 30)
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getFriendlyError(err, '暂时无法读取全服荣誉榜，请稍后再试～'));
          setData(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [kind, reloadTick]);

  const activeMeta = LEADERBOARD_TABS.find((t) => t.kind === kind) ?? LEADERBOARD_TABS[0];

  const handleRowClick = (entry: LeaderboardEntry) => {
    audio.playSfx('click');
    if (!isAuthenticated) {
      onToast('登录后就能点击查看这位训练师的名片啦！');
      return;
    }
    onOpenTrainerCard(entry.quwanId);
  };

  return (
    <V2ModalFrame modalId="leaderboard" heading="全服排行榜" width={950} height={574} onClose={onClose}>
      <div className="isle-stack isle-lb">
        <div className="isle-row">
          <V2TabsBar
            label="排行榜分类"
            value={kind}
            tabs={LEADERBOARD_TABS.map((t) => ({ id: t.kind, label: t.label }))}
            onChange={(next) => {
              audio.playSfx('cardSnap');
              setKind(next);
            }}
          />
          <V2GameButton
            className="isle-compact"
            tone="wood"
            disabled={loading}
            onClick={() => setReloadTick((v) => v + 1)}
          >
            刷新
          </V2GameButton>
        </div>
        {kind === 'pokedex' && (
          <p className="isle-lb-rule" data-testid="leaderboard-tiebreak-note">
            {POKEDEX_LEADERBOARD_TIEBREAK_COPY}
          </p>
        )}
        {loading || error || !data?.entries.length ? (
          <V2EmptyState
            icon="./assets/v2/overworld/mini_rank.png"
            heading={loading ? '正在读取排名…' : error || '榜首虚位以待'}
            hint={error ? '请稍后刷新。' : undefined}
          />
        ) : (
          <div className="isle-split">
            <V2PaperCard
              heading={data.entries[0].nickname}
              illustration={<Portrait trainer={data.entries[0]} large />}
              meta={['全服冠军', formatLeaderboardScore(kind, data.entries[0])]}
              action={<V2GameButton onClick={() => handleRowClick(data.entries[0])}>查看名片</V2GameButton>}
            />
            <div className="isle-list" key={kind} aria-label={activeMeta.colTitle}>
              {data.entries.map((entry) => (
                <button
                  type="button"
                  className="isle-tile isle-person"
                  key={entry.quwanId}
                  onClick={() => handleRowClick(entry)}
                >
                  <strong>第 {entry.rank} 名</strong>
                  <Portrait trainer={entry} />
                  <span className="isle-stack">
                    <b>{entry.nickname}</b>
                    <small>
                      {entry.badgeCount} 枚徽章{entry.online && ' · 在线'}
                    </small>
                  </span>
                  <strong>{formatLeaderboardScore(kind, entry)}</strong>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="isle-actions">
          {!isAuthenticated
            ? '登录后就能查看自己的排名'
            : data?.myRank
              ? `我的排名 · 第 ${data.myRank.rank} 名　${data.myRank.nickname}　${formatLeaderboardScore(kind, data.myRank)}`
              : !loading && !error && '继续冒险，争取登上排行榜！'}
        </div>
      </div>
    </V2ModalFrame>
  );
};

// ==================== 4. LiveChatDrawer ====================

export interface LiveChatDrawerProps {
  open: boolean;
  channel: ChatChannel;
  onChangeChannel: (ch: ChatChannel) => void;
  mapName: string;
  isPrivateMap: boolean;
  mapMessages: ChatMessagePayload[];
  worldMessages: ChatMessagePayload[];
  selfQuwanId: string | null;
  onClose: () => void;
  onClickSender?: (quwanId: string) => void;
  onSendMessage?: (text: string) => void;
  cozyPlacement?: boolean;
}

export const LiveChatDrawer: React.FC<LiveChatDrawerProps> = ({
  open,
  channel,
  onChangeChannel,
  mapName,
  isPrivateMap,
  mapMessages,
  worldMessages,
  selfQuwanId,
  onClose,
  onClickSender,
  onSendMessage,
  cozyPlacement = false,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState('');
  const messages = channel === 'world' ? worldMessages : mapMessages;

  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, channel, messages.length]);

  const handleComposeSubmit = () => {
    if (!onSendMessage) return;
    const text = draft.trim();
    if (!text) return;
    onSendMessage(text);
    setDraft('');
  };

  if (!open) return null;

  return (
    <aside
      className="isle-chat isle-sheet isle-stack"
      data-cozy={cozyPlacement}
      aria-label="聊天记录抽屉"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="isle-row">
        <V2TabsBar
          label="聊天频道"
          value={channel}
          onChange={onChangeChannel}
          tabs={
            isPrivateMap
              ? [{ id: 'world', label: '世界频道 · 小屋在线' }]
              : [
                  { id: 'map', label: `同图 (${mapName})` },
                  { id: 'world', label: '世界频道' },
                ]
          }
        />
        <button type="button" className="isle-shut" onClick={onClose} aria-label="收起聊天记录">
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </button>
      </div>
      <div ref={listRef} className="isle-list" role="log">
        {!messages.length ? (
          <V2EmptyState
            heading="还没有人说话"
            hint="在下方发一句问候吧！"
            icon="./assets/v2/overworld/icon_chat_emote.png"
          />
        ) : (
          messages.map((msg) => {
            const self = msg.senderQuwanId === selfQuwanId;
            return (
              <div key={msg.id} className="isle-message" data-self={self}>
                <div className="isle-row">
                  {self || !onClickSender ? (
                    <b>
                      {msg.senderNickname}
                      {self && ' (我)'}
                    </b>
                  ) : (
                    <button type="button" onClick={() => onClickSender(msg.senderQuwanId)}>
                      {msg.senderNickname}
                    </button>
                  )}
                  <small>{formatChatTime(msg.sentAt)}</small>
                </div>
                {msg.text}
              </div>
            );
          })
        )}
      </div>
      {onSendMessage && (
        <div className="isle-row">
          <input
            type="text"
            className="isle-field"
            value={draft}
            maxLength={80}
            placeholder={
              channel === 'world' || isPrivateMap
                ? '发送世界频道消息，回车发送…'
                : `在${mapName}说点什么，回车发送…`
            }
            aria-label="世界聊天输入框"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                if (e.nativeEvent.isComposing) return;
                e.preventDefault();
                handleComposeSubmit();
              } else if (e.key === 'Escape') {
                if (e.nativeEvent.isComposing) return;
                e.preventDefault();
                onClose();
              }
            }}
          />
          <V2GameButton className="isle-compact" onClick={handleComposeSubmit} disabled={!draft.trim()}>
            发送
          </V2GameButton>
        </div>
      )}
    </aside>
  );
};
