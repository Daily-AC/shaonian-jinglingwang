import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ChatChannel,
  ChatMessagePayload,
  FriendListItem,
  FriendRequestItem,
  FriendVisitSnapshot,
  GlobalLeaderboardResponse,
  HomeVisitLogEntry,
  LeaderboardEntry,
  LeaderboardKind,
  TrainerPartyPreview,
  TrainerPublicCard,
  VisitFarmPlotPreview,
} from '../../shared/protocol.ts';
import { validateQuwanId } from '../../shared/protocol.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import type { MapId, SaveSlot } from '../data/types.ts';
import { MAPS } from '../data/world.ts';
import {
  blessFriendHomeApi,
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
import {
  CrownStrip,
  FlashModal,
  PearlDot,
  resolveHeroCostumeSprite,
  UnifiedModal,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import '../styles/social-ghibli.css';
import '../styles/wave56-2013.css';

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
        <path d="M11 26C15 23.5 25 23.5 29 26" fill="none" stroke="#5E3310" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  const meta = CROP_VISUAL_META[cropId] ?? { name: '奇妙果实', color: '#FACC15' };
  if (!mature) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
        <path d="M20 34V18" stroke="#15803D" strokeWidth="3.8" strokeLinecap="round" />
        <path
          d="M20 22C12 20 9 14 11 10C16 10 20 14 20 22Z"
          fill="#4ADE80"
          stroke="#1E0B03"
          strokeWidth="2.1"
        />
        <path
          d="M20 20C28 18 31 12 29 8C24 8 20 12 20 20Z"
          fill="#86EFAC"
          stroke="#1E0B03"
          strokeWidth="2.1"
        />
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

const TrainerAvatarBadge: React.FC<{
  gender: 'M' | 'F';
  costumeId: string;
  nickname: string;
  online?: boolean;
  showStatus?: boolean;
  small?: boolean;
}> = ({ gender, costumeId, nickname, online = false, showStatus = false, small = false }) => {
  const spriteSrc = assetUrl(resolveHeroCostumeSprite(toHeroGender(gender), costumeId));
  return (
    <span className={`soc-gh-avatar-wrap${small ? ' soc-gh-avatar-wrap--sm' : ''}`}>
      <span className="soc-gh-avatar-circle">
        <img
          src={spriteSrc}
          alt={nickname}
          draggable={false}
          className="soc-gh-avatar-img"
          onError={(e) => {
            applyLocalAssetFallback(e.currentTarget);
          }}
        />
      </span>
      {showStatus && (
        <span
          className={`soc-gh-avatar-status ${online ? 'soc-gh-dot--on' : 'soc-gh-dot--off'}`}
          aria-hidden="true"
        />
      )}
    </span>
  );
};

const SocialEmptyCrest: React.FC<{ kind: 'friends' | 'home' | 'trophy' | 'card' }> = ({ kind }) => (
  <div className="w56-empty-crest" aria-hidden="true">
    {kind === 'trophy' ? (
      <svg width="44" height="44" viewBox="0 0 48 48">
        <path
          d="M14 9H34V20C34 26.5 29.5 31 24 31C18.5 31 14 26.5 14 20V9Z"
          fill="#FFE46B"
          stroke="#1E0B03"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <path d="M14 13H8C8 19 10.5 22.5 14.5 23" fill="none" stroke="#1E0B03" strokeWidth="2.8" strokeLinecap="round" />
        <path d="M34 13H40C40 19 37.5 22.5 33.5 23" fill="none" stroke="#1E0B03" strokeWidth="2.8" strokeLinecap="round" />
        <rect x="21" y="31" width="6" height="6" fill="#D97706" stroke="#1E0B03" strokeWidth="2.4" />
        <rect x="14" y="37" width="20" height="5" rx="2" fill="#8E4A20" stroke="#1E0B03" strokeWidth="2.4" />
        <polygon points="24,13 25.9,17.3 30.5,17.8 27,20.9 28,25.4 24,23 20,25.4 21,20.9 17.5,17.8 22.1,17.3" fill="#FFFDF4" stroke="#9A3412" strokeWidth="1.2" />
      </svg>
    ) : kind === 'home' ? (
      <svg width="44" height="44" viewBox="0 0 48 48">
        <path d="M7 23L24 9L41 23" fill="#E84C2B" stroke="#1E0B03" strokeWidth="2.8" strokeLinejoin="round" />
        <rect x="12" y="22" width="24" height="18" rx="2.5" fill="#FFF6DC" stroke="#1E0B03" strokeWidth="2.6" />
        <rect x="20" y="29" width="8" height="11" rx="1.5" fill="#8E4A20" stroke="#1E0B03" strokeWidth="2.2" />
        <circle cx="24" cy="17" r="2.8" fill="#FFE866" stroke="#1E0B03" strokeWidth="1.8" />
        <path d="M33 34C36 31 40 31 41 34C38 37 35 37 33 34Z" fill="#4ADE80" stroke="#1E0B03" strokeWidth="1.8" />
      </svg>
    ) : kind === 'card' ? (
      <svg width="44" height="44" viewBox="0 0 48 48">
        <rect x="7" y="11" width="34" height="26" rx="5" fill="#FFF8E2" stroke="#1E0B03" strokeWidth="2.6" />
        <circle cx="17" cy="22" r="5" fill="#67D4FF" stroke="#1E0B03" strokeWidth="2.2" />
        <path d="M11.5 32C12.5 28.5 14.5 27 17 27C19.5 27 21.5 28.5 22.5 32" fill="#F59E0B" stroke="#1E0B03" strokeWidth="2.1" strokeLinecap="round" />
        <line x1="26" y1="19" x2="36" y2="19" stroke="#5E2B10" strokeWidth="2.6" strokeLinecap="round" />
        <line x1="26" y1="25" x2="34" y2="25" stroke="#8E4A20" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="26" y1="30" x2="32" y2="30" stroke="#B8721E" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    ) : (
      <svg width="44" height="44" viewBox="0 0 48 48">
        <circle cx="18" cy="18" r="6" fill="#7AD8FF" stroke="#1E0B03" strokeWidth="2.4" />
        <circle cx="31" cy="20" r="5.5" fill="#FF9EC2" stroke="#1E0B03" strokeWidth="2.4" />
        <path d="M8 36C9.5 29.5 13 26.5 18 26.5C23 26.5 26.5 29.5 28 36" fill="#4ADE80" stroke="#1E0B03" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M24 36C25.2 31 27.8 28.5 31.5 28.5C35.2 28.5 37.8 31 39 36" fill="#FACC15" stroke="#1E0B03" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    )}
  </div>
);

const PodiumMedalIcon: React.FC<{ rank: 1 | 2 | 3 }> = ({ rank }) => {
  const fill = rank === 1 ? '#FFE44D' : rank === 2 ? '#E2ECF7' : '#F2A863';
  const stroke = '#1E0B03';
  if (rank === 1) {
    return (
      <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M2.5 14.5L4.5 6.5L8.2 10L10 4.5L11.8 10L15.5 6.5L17.5 14.5Z"
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <rect x="3.5" y="14.5" width="13" height="2.4" rx="1" fill="#F59E0B" stroke={stroke} strokeWidth="1.4" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
      <polygon
        points="10,2 12.4,7.2 18,7.9 13.8,11.8 14.9,17.4 10,14.6 5.1,17.4 6.2,11.8 2,7.9 7.6,7.2"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
};

const PartySpriteImg: React.FC<{
  speciesId: string;
  isShiny: boolean;
  alt: string;
  className: string;
}> = ({ speciesId, isShiny, alt, className }) => {
  const spriteKey = `${speciesId}:${isShiny ? 's' : 'n'}`;
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const fallbackNormal = fallbackKey === spriteKey;

  const rawPath = fallbackNormal
    ? getSpriteAssetPath(speciesId, false)
    : getSpriteAssetPath(speciesId, isShiny);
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

// ==================== 1. OnlineTrainerCardModal ====================

export interface OnlineTrainerCardModalProps {
  targetQuwanId: string;
  fallbackNickname?: string;
  isAuthenticated: boolean;
  localSaveFallback?: SaveSlot | null;
  onOpenCostume?: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
  onVisitHome: (quwanId: string) => void;
  onChallengeDuel: (quwanId: string, nickname: string) => void;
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
  onOpenCostume,
  onClose,
  onToast,
  onVisitHome,
  onChallengeDuel,
  onFriendsChanged,
}) => {
  const localSaveFallbackRef = useRef(localSaveFallback);
  localSaveFallbackRef.current = localSaveFallback;
  const isSelfLocalFallback = Boolean(
    localSaveFallback && localSaveFallback.quwanId === targetQuwanId,
  );
  const [card, setCard] = useState<TrainerPublicCard | null>(() =>
    !isAuthenticated && isSelfLocalFallback && localSaveFallback
      ? buildLocalSelfTrainerCard(localSaveFallback)
      : null,
  );
  const [loading, setLoading] = useState<boolean>(isAuthenticated);
  const [error, setError] = useState<string | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [copied, setCopied] = useState(false);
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

  const partySlots = useMemo(() => {
    const list: Array<TrainerPartyPreview | null> = [];
    const src = card?.partyPreview ?? [];
    for (let i = 0; i < 6; i += 1) {
      list.push(src[i] ?? null);
    }
    return list;
  }, [card?.partyPreview]);

  return (
    <FlashModal
      title="训练师名片"
      icon="guide"
      variant="parchment"
      width={620}
      height={440}
      onClose={onClose}
      bodyStyle={{
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        overflow: 'hidden',
      }}
    >
      {!isAuthenticated && !card ? (
        <div className="soc-gh-empty-box">
          <SocialEmptyCrest kind="card" />
          <div className="soc-gh-empty-title">
            {fallbackNickname ? `想认识 ${fallbackNickname} 吗？` : '登录后解锁训练师名片'}
          </div>
          <div className="soc-gh-empty-text">
            登录趣丸账号后就能查看小伙伴的随身精灵阵容、互加好友、串门浇水和发起约战啦！
          </div>
        </div>
      ) : loading ? (
        <>
          <div className="soc-gh-card-layout">
            <div className="soc-gh-parch-card soc-gh-hero-panel">
              <div className="soc-gh-skel" style={{ width: '76%', height: 22 }} />
              <div className="soc-gh-skel" style={{ width: '100%', height: 152 }} />
              <div className="soc-gh-skel" style={{ width: '64%', height: 20 }} />
              <div className="soc-gh-skel" style={{ width: '82%', height: 24 }} />
            </div>
            <div className="soc-gh-card-right">
              <div className="soc-gh-stats-grid">
                {[0, 1, 2, 3].map((k) => (
                  <div key={k} className="soc-gh-skel" style={{ height: 52 }} />
                ))}
              </div>
              <div className="soc-gh-skel" style={{ flex: 1 }} />
            </div>
          </div>
          <div className="soc-gh-skel" style={{ height: 42 }} />
        </>
      ) : error || !card ? (
        <div className="soc-gh-empty-box">
          <HandPaintedIcon name="warningSign" size={32} />
          <div className="soc-gh-empty-title">名片暂时没找到</div>
          <div className="soc-gh-empty-text">{error ?? '这位训练师的资料暂时无法查看哦～'}</div>
          <button
            type="button"
            className="soc-gh-btn soc-gh-btn--gold"
            onClick={() => {
              audio.playSfx('click');
              void loadCard();
            }}
          >
            <HandPaintedIcon name="refresh" size={14} color="#2B1203" />
            重新加载
          </button>
        </div>
      ) : (
        <>
          <div className="soc-gh-card-layout">
            {/* Left hero card */}
            <div className="soc-gh-parch-card soc-gh-hero-panel">
              <span
                className={`soc-gh-online-pill ${
                  card.online ? 'soc-gh-online-pill--on' : 'soc-gh-online-pill--off'
                }`}
                title={card.online ? `当前在线 · ${getMapDisplayName(card.currentMapId)}` : '暂时离线'}
              >
                <span
                  className={`soc-gh-dot ${card.online ? 'soc-gh-dot--on' : 'soc-gh-dot--off'}`}
                  aria-hidden="true"
                />
                {card.online ? `当前在线 · ${getMapDisplayName(card.currentMapId)}` : '暂时离线'}
              </span>

              <div className="soc-gh-hero-stage">
                <img
                  src={assetUrl(resolveHeroCostumeSprite(toHeroGender(card.gender), card.costumeId))}
                  alt={card.nickname}
                  draggable={false}
                  className="soc-gh-hero-art"
                  onError={(e) => {
                    applyLocalAssetFallback(e.currentTarget);
                  }}
                />
              </div>

              <div className="soc-gh-hero-name" title={card.nickname}>
                {card.nickname}
              </div>

              <button
                type="button"
                className={`soc-gh-id-copy soc-gh-tabular${copied ? ' soc-gh-id-copy--copied' : ''}`}
                onClick={() => void handleCopyId(card.quwanId)}
                title="点击一键复制 8 位趣丸号"
              >
                <span>{copied ? '已复制 ✓' : `趣丸号 ${card.quwanId}`}</span>
              </button>

              <span className="soc-gh-pill soc-gh-pill--wood">{card.serverName}</span>
            </div>

            {/* Right stats & party */}
            <div className="soc-gh-card-right">
              <div className="soc-gh-stats-grid">
                <div className="soc-gh-stat-tile">
                  <span className="soc-gh-stat-label">总战斗力</span>
                  <span className="soc-gh-stat-val soc-gh-tabular">
                    {card.totalPower.toLocaleString()}
                  </span>
                </div>
                <div className="soc-gh-stat-tile">
                  <span className="soc-gh-stat-label">徽章数</span>
                  <span className="soc-gh-stat-val soc-gh-tabular">{card.badgeCount} 枚</span>
                </div>
                <div className="soc-gh-stat-tile">
                  <span className="soc-gh-stat-label">图鉴已收服</span>
                  <span className="soc-gh-stat-val soc-gh-tabular">{card.caughtCount} 只</span>
                </div>
                <div className="soc-gh-stat-tile">
                  <span className="soc-gh-stat-label">梦幻之塔最高层</span>
                  <span className="soc-gh-stat-val soc-gh-tabular">
                    第 {card.dreamTowerFloor} 层
                  </span>
                </div>
              </div>

              <div className="soc-gh-parch-card soc-gh-party-box">
                <div className="soc-gh-section-head">
                  <span>出战精灵阵容</span>
                  <span className="soc-gh-tabular">
                    {card.partyPreview.length}/6 · 最高 Lv.{card.highestLevel}
                  </span>
                </div>
                <div className="soc-gh-party-grid">
                  {partySlots.map((p, idx) => {
                    if (!p) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          className="soc-gh-party-tile soc-gh-party-tile--empty"
                        >
                          空位
                        </div>
                      );
                    }
                    const sp = getSpecies(p.speciesId);
                    const monName = p.nickname || sp.name;
                    return (
                      <div key={`${p.speciesId}-${idx}`} className="soc-gh-party-tile" title={`${monName} Lv.${p.level}`}>
                        {p.isShiny && (
                          <span className="soc-gh-shiny-mark" title="稀有异色精灵">
                            ★
                          </span>
                        )}
                        <PartySpriteImg
                          speciesId={p.speciesId}
                          isShiny={p.isShiny}
                          alt={monName}
                          className="soc-gh-party-sprite"
                        />
                        <span className="soc-gh-party-name">{monName}</span>
                        <span className="soc-gh-party-meta soc-gh-tabular">
                          <span>Lv.{p.level}</span>
                          <CrownStrip
                            quality={p.crownGrade}
                            isShiny={p.isShiny}
                            size={9}
                            showEmpty={false}
                          />
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Action Bar */}
          <div className="soc-gh-card-actions">
            {card.friendshipStatus === 'self' ? (
              <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span className="soc-gh-pill soc-gh-pill--gold">这是你自己的训练师名片</span>
                {onOpenCostume && (
                  <button
                    type="button"
                    className="soc-gh-btn soc-gh-btn--gold"
                    onClick={() => {
                      audio.playSfx('click');
                      onOpenCostume();
                    }}
                  >
                    <HandPaintedIcon name="sparkle" size={14} color="#2B1203" />
                    人物换装
                  </button>
                )}
              </div>
            ) : (
              <>
                <div>
                  {card.friendshipStatus === 'none' && (
                    <button
                      type="button"
                      className="soc-gh-btn soc-gh-btn--meadow"
                      disabled={friendBusy}
                      onClick={() => void handleSendFriend()}
                    >
                      <HandPaintedIcon name="heart" size={14} color="#FFFFFF" />
                      {friendBusy ? '发送中...' : '加为好友'}
                    </button>
                  )}
                  {card.friendshipStatus === 'pending_out' && (
                    <button
                      type="button"
                      className="soc-gh-btn soc-gh-btn--muted"
                      disabled
                    >
                      已发申请
                    </button>
                  )}
                  {card.friendshipStatus === 'pending_in' && (
                    <button
                      type="button"
                      className="soc-gh-btn soc-gh-btn--meadow"
                      disabled={friendBusy}
                      onClick={() => void handleAcceptFriend()}
                    >
                      <HandPaintedIcon name="check" size={14} color="#FFFFFF" />
                      {friendBusy ? '处理中...' : '同意好友'}
                    </button>
                  )}
                  {card.friendshipStatus === 'friends' && (
                    <span className="soc-gh-pill soc-gh-pill--green">
                      <HandPaintedIcon name="check" size={12} color="#133A05" />
                      已是好友
                    </span>
                  )}
                </div>

                <div className="soc-gh-card-actions-right">
                  <button
                    type="button"
                    className="soc-gh-btn soc-gh-btn--azure"
                    onClick={() => {
                      audio.playSfx('click');
                      onVisitHome(card.quwanId);
                    }}
                  >
                    <HandPaintedIcon name="drawerHome" size={14} color="#FFFFFF" />
                    参观小屋
                  </button>
                  <button
                    type="button"
                    className="soc-gh-btn soc-gh-btn--crimson"
                    disabled={!card.online}
                    title={card.online ? `向 ${card.nickname} 发起切磋约战` : '对方当前离线，上线后即可约战'}
                    onClick={() => {
                      if (!card.online) return;
                      audio.playSfx('click');
                      onChallengeDuel(card.quwanId, card.nickname);
                    }}
                  >
                    <HandPaintedIcon name="sword" size={14} color="#FFFFFF" />
                    发起约战
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </FlashModal>
  );
};

// ==================== 2. FriendsAndVisitModal ====================

export interface FriendsAndVisitModalProps {
  save: SaveSlot;
  isAuthenticated: boolean;
  initialTab?: 'friends' | 'requests' | 'visit';
  initialVisitQuwanId?: string | null;
  onClose: () => void;
  onToast: (msg: string) => void;
  onOpenTrainerCard: (quwanId: string) => void;
  onChallengeDuel: (quwanId: string, nickname: string) => void;
  onSlotPearlsCredited?: (updatedSlot: {
    slotIndex: 0 | 1 | 2;
    version: number;
    pearls: number;
    stamps: number;
  }) => void;
  onPendingCountChange?: (incomingCount: number) => void;
}

export const FriendsAndVisitModal: React.FC<FriendsAndVisitModalProps> = ({
  save,
  isAuthenticated,
  initialTab = 'friends',
  initialVisitQuwanId = null,
  onClose,
  onToast,
  onOpenTrainerCard,
  onChallengeDuel,
  onSlotPearlsCredited,
  onPendingCountChange,
}) => {
  const [tab, setTab] = useState<'friends' | 'requests' | 'visit'>(
    initialVisitQuwanId ? 'visit' : initialTab,
  );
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
      onToast(
        accept
          ? `已同意 ${reqItem.nickname} 的好友申请！`
          : `已婉拒 ${reqItem.nickname} 的好友申请`,
      );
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
      const res = await blessFriendHomeApi(visitQuwanId, action, save.slotIndex);
      if (res.newlyBlessed && res.updatedSlot) {
        onSlotPearlsCredited?.(res.updatedSlot);
      }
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

  const visitPlots = useMemo(
    () => (visitData ? padNinePlots(visitData.farmPlots) : []),
    [visitData],
  );
  const maturePlotCount = useMemo(
    () => visitPlots.filter((p) => p.cropId && p.mature).length,
    [visitPlots],
  );
  const plantedPlotCount = useMemo(
    () => visitPlots.filter((p) => Boolean(p.cropId)).length,
    [visitPlots],
  );

  return (
    <FlashModal
      title="好友与串门小屋"
      icon="guide"
      variant="wood_spring"
      width={820}
      height={516}
      onClose={onClose}
      bodyStyle={{
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
      }}
    >
      {!isAuthenticated ? (
        <div className="soc-gh-empty-box">
          <SocialEmptyCrest kind="home" />
          <div className="soc-gh-empty-title">开启好友串门之旅</div>
          <div className="soc-gh-empty-text">
            登录趣丸账号后就能添加好友、互相串门给菜地浇水领珍珠啦！
          </div>
          <div className="soc-gh-guest-chips">
            <span className="soc-gh-pill soc-gh-pill--green">输入 8 位趣丸号加好友</span>
            <span className="soc-gh-pill soc-gh-pill--gold">每日串门送祝福 +300 珍珠</span>
            <span className="soc-gh-pill soc-gh-pill--azure">邀请在线好友随时切磋</span>
          </div>
        </div>
      ) : (
        <>
          {/* Top 3-tab bar */}
          <div className="soc-gh-tabs">
            <div className="soc-gh-tab-group" role="tablist" aria-label="好友与串门页签">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'friends'}
                className={`soc-gh-tab soc-gh-tabular${tab === 'friends' ? ' soc-gh-tab--active' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setTab('friends');
                }}
              >
                好友列表 ({friends.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'requests'}
                className={`soc-gh-tab soc-gh-tabular${tab === 'requests' ? ' soc-gh-tab--active' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setTab('requests');
                }}
              >
                <span>好友申请 ({incoming.length})</span>
                {incoming.length > 0 && (
                  <span className="soc-gh-badge-red soc-gh-tabular">{incoming.length}</span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'visit'}
                className={`soc-gh-tab${tab === 'visit' ? ' soc-gh-tab--active' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setTab('visit');
                }}
              >
                {visitData && tab === 'visit' ? `串门小屋 · ${visitData.host.nickname}` : '串门小屋'}
              </button>
            </div>

            <button
              type="button"
              className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--parch"
              disabled={listLoading || visitLoading}
              onClick={() => {
                audio.playSfx('click');
                if (tab === 'visit' && visitQuwanId) {
                  void loadVisitHome(visitQuwanId);
                } else {
                  void loadFriendsList();
                }
              }}
            >
              <HandPaintedIcon name="refresh" size={13} color="#2B1203" />
              刷新
            </button>
          </div>

          {/* Tab 1: Friends List */}
          {tab === 'friends' && (
            <>
              <div className="soc-gh-parch-card soc-gh-add-bar">
                <span className="soc-gh-add-label">趣丸号加好友</span>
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
                  className="soc-gh-input soc-gh-tabular"
                />
                {addError && <span className="soc-gh-inline-err">{addError}</span>}
                <button
                  type="button"
                  className="soc-gh-btn soc-gh-btn--gold"
                  disabled={addBusy}
                  onClick={() => void handleAddFriend()}
                >
                  {addBusy ? '发送中...' : '发送申请'}
                </button>
              </div>

              {listLoading ? (
                <div className="soc-gh-list" style={{ flex: 1 }}>
                  {[0, 1, 2, 3].map((k) => (
                    <div key={k} className="soc-gh-skel" style={{ height: 60 }} />
                  ))}
                </div>
              ) : listError ? (
                <div className="soc-gh-empty-box">
                  <HandPaintedIcon name="warningSign" size={30} />
                  <div className="soc-gh-empty-text">{listError}</div>
                  <button
                    type="button"
                    className="soc-gh-btn soc-gh-btn--gold"
                    onClick={() => void loadFriendsList()}
                  >
                    重新加载
                  </button>
                </div>
              ) : friends.length === 0 ? (
                <div className="soc-gh-empty-box">
                  <SocialEmptyCrest kind="friends" />
                  <div className="soc-gh-empty-title">好友列表还是空的呢</div>
                  <div className="soc-gh-empty-text">
                    在城镇里点击身边的在线训练师打开名片，或在上方输入小伙伴的 8 位趣丸号，就能互加好友一起串门啦！
                  </div>
                </div>
              ) : (
                <div className="soc-gh-scroll">
                  <div className="soc-gh-list">
                    {friends.map((f) => {
                      const isConfirming = confirmRemoveId === f.quwanId;
                      const isBusy = busyQuwanId === f.quwanId;
                      return (
                        <div
                          key={f.quwanId}
                          className={`soc-gh-friend-row${f.online ? ' soc-gh-friend-row--online' : ''}`}
                        >
                          <div className="soc-gh-friend-main">
                            <TrainerAvatarBadge
                              gender={f.gender}
                              costumeId={f.costumeId}
                              nickname={f.nickname}
                              online={f.online}
                              showStatus
                            />
                            <div className="soc-gh-friend-info">
                              <div className="soc-gh-friend-top">
                                <span className="soc-gh-friend-name" title={f.nickname}>
                                  {f.nickname}
                                </span>
                                <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                                  #{f.quwanId}
                                </span>
                                <span
                                  className={`soc-gh-online-pill ${
                                    f.online ? 'soc-gh-online-pill--on' : 'soc-gh-online-pill--off'
                                  }`}
                                >
                                  <span
                                    className={`soc-gh-dot ${
                                      f.online ? 'soc-gh-dot--on' : 'soc-gh-dot--off'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  {f.online ? `在线 · ${getMapDisplayName(f.currentMapId)}` : '离线'}
                                </span>
                              </div>
                              <div className="soc-gh-friend-sub soc-gh-tabular">
                                <span>徽章 {f.badgeCount} 枚</span>
                                <span>总战力 {f.totalPower.toLocaleString()}</span>
                                <span>{f.serverName}</span>
                              </div>
                            </div>
                          </div>

                          <div className="soc-gh-friend-actions">
                            <button
                              type="button"
                              className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--meadow"
                              onClick={() => handleOpenVisit(f.quwanId)}
                            >
                              串门
                            </button>
                            <button
                              type="button"
                              className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--crimson"
                              disabled={!f.online}
                              title={f.online ? `邀请 ${f.nickname} 切磋对战` : '对方当前离线，上线后即可约战'}
                              onClick={() => {
                                if (!f.online) return;
                                audio.playSfx('click');
                                onChallengeDuel(f.quwanId, f.nickname);
                              }}
                            >
                              约战
                            </button>
                            <button
                              type="button"
                              className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--azure"
                              onClick={() => {
                                audio.playSfx('click');
                                onOpenTrainerCard(f.quwanId);
                              }}
                            >
                              名片
                            </button>
                            {isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--crimson"
                                  disabled={isBusy}
                                  onClick={() => void handleConfirmRemove(f)}
                                >
                                  {isBusy ? '移除中' : '确认移除'}
                                </button>
                                <button
                                  type="button"
                                  className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--parch"
                                  disabled={isBusy}
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setConfirmRemoveId(null);
                                  }}
                                >
                                  取消
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--muted"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setConfirmRemoveId(f.quwanId);
                                }}
                              >
                                移除
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Tab 2: Friend Requests */}
          {tab === 'requests' && (
            <div className="soc-gh-scroll">
              <div className="soc-gh-req-section">
                <div className="soc-gh-req-heading soc-gh-tabular">
                  收到的好友申请 ({incoming.length})
                </div>
                {incoming.length === 0 ? (
                  <div className="soc-gh-req-empty">暂时没有收到新的好友申请哦～</div>
                ) : (
                  incoming.map((r) => {
                    const isBusy = busyQuwanId === r.quwanId;
                    return (
                      <div key={r.quwanId} className="soc-gh-friend-row">
                        <div className="soc-gh-friend-main">
                          <TrainerAvatarBadge
                            gender={r.gender}
                            costumeId={r.costumeId}
                            nickname={r.nickname}
                          />
                          <div className="soc-gh-friend-info">
                            <div className="soc-gh-friend-top">
                              <span className="soc-gh-friend-name">{r.nickname}</span>
                              <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                                #{r.quwanId}
                              </span>
                            </div>
                            <div className="soc-gh-friend-sub soc-gh-tabular">
                              <span>徽章 {r.badgeCount} 枚</span>
                              <span>想和你成为好朋友</span>
                            </div>
                          </div>
                        </div>
                        <div className="soc-gh-friend-actions">
                          <button
                            type="button"
                            className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--meadow"
                            disabled={isBusy}
                            onClick={() => void handleRespondRequest(r, true)}
                          >
                            同意
                          </button>
                          <button
                            type="button"
                            className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--muted"
                            disabled={isBusy}
                            onClick={() => void handleRespondRequest(r, false)}
                          >
                            婉拒
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="soc-gh-req-section">
                <div className="soc-gh-req-heading soc-gh-tabular">
                  发出的好友申请 ({outgoing.length})
                </div>
                {outgoing.length === 0 ? (
                  <div className="soc-gh-req-empty">还没有等待对方同意的申请。</div>
                ) : (
                  outgoing.map((r) => (
                    <div key={r.quwanId} className="soc-gh-friend-row">
                      <div className="soc-gh-friend-main">
                        <TrainerAvatarBadge
                          gender={r.gender}
                          costumeId={r.costumeId}
                          nickname={r.nickname}
                        />
                        <div className="soc-gh-friend-info">
                          <div className="soc-gh-friend-top">
                            <span className="soc-gh-friend-name">{r.nickname}</span>
                            <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                              #{r.quwanId}
                            </span>
                          </div>
                          <div className="soc-gh-friend-sub soc-gh-tabular">
                            <span>徽章 {r.badgeCount} 枚</span>
                          </div>
                        </div>
                      </div>
                      <span className="soc-gh-pill soc-gh-pill--gold">等待对方同意</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 3: Visit Friend Home */}
          {tab === 'visit' && (
            <div className="soc-gh-visit-wrap">
              {!visitQuwanId ? (
                <div className="soc-gh-empty-box">
                  <SocialEmptyCrest kind="home" />
                  <div className="soc-gh-empty-title">去哪位好朋友的小屋串门？</div>
                  {friends.length > 0 ? (
                    <>
                      <div className="soc-gh-empty-text">
                        选择一位好友参观 TA 的庄园菜地和随身精灵，每天首次送出祝福还能领 +300 珍珠！
                      </div>
                      <div className="soc-gh-visit-picker">
                        {friends.slice(0, 6).map((f) => (
                          <button
                            key={f.quwanId}
                            type="button"
                            className="soc-gh-friend-row"
                            style={{ cursor: 'pointer', padding: '6px 10px' }}
                            onClick={() => handleOpenVisit(f.quwanId)}
                          >
                            <div className="soc-gh-friend-main">
                              <TrainerAvatarBadge
                                gender={f.gender}
                                costumeId={f.costumeId}
                                nickname={f.nickname}
                                online={f.online}
                                showStatus
                                small
                              />
                              <div className="soc-gh-friend-info">
                                <span className="soc-gh-friend-name">{f.nickname}</span>
                                <span className="soc-gh-friend-sub soc-gh-tabular">
                                  #{f.quwanId} · {f.badgeCount} 徽章
                                </span>
                              </div>
                            </div>
                            <span className="soc-gh-pill soc-gh-pill--green">去串门</span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="soc-gh-empty-text">
                        先去添加几位好朋友，就能来他们的小屋菜地串门浇水啦！
                      </div>
                      <button
                        type="button"
                        className="soc-gh-btn soc-gh-btn--gold"
                        onClick={() => {
                          audio.playSfx('click');
                          setTab('friends');
                        }}
                      >
                        去添加好友
                      </button>
                    </>
                  )}
                </div>
              ) : visitLoading ? (
                <>
                  <div className="soc-gh-skel" style={{ height: 54 }} />
                  <div className="soc-gh-skel" style={{ height: 42 }} />
                  <div className="soc-gh-visit-cols">
                    <div className="soc-gh-skel" style={{ height: '100%' }} />
                    <div className="soc-gh-skel" style={{ height: '100%' }} />
                  </div>
                </>
              ) : visitError || !visitData ? (
                <div className="soc-gh-empty-box">
                  <HandPaintedIcon name="warningSign" size={30} />
                  <div className="soc-gh-empty-text">{visitError ?? '小屋暂时无法打开哦～'}</div>
                  <div style={{ display: 'inline-flex', gap: 8 }}>
                    <button
                      type="button"
                      className="soc-gh-btn soc-gh-btn--gold"
                      onClick={() => void loadVisitHome(visitQuwanId)}
                    >
                      重新加载
                    </button>
                    <button
                      type="button"
                      className="soc-gh-btn soc-gh-btn--parch"
                      onClick={() => {
                        audio.playSfx('click');
                        setTab('friends');
                      }}
                    >
                      返回好友列表
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Host Banner */}
                  <div className="soc-gh-parch-card soc-gh-visit-host">
                    <div className="soc-gh-friend-main">
                      <TrainerAvatarBadge
                        gender={visitData.host.gender}
                        costumeId={visitData.host.costumeId}
                        nickname={visitData.host.nickname}
                        online={visitData.host.online}
                        showStatus
                      />
                      <div className="soc-gh-friend-info">
                        <div className="soc-gh-friend-top">
                          <span className="soc-gh-friend-name">{visitData.host.nickname} 的小屋</span>
                          <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                            趣丸号 {visitData.host.quwanId}
                          </span>
                          <span className="soc-gh-pill soc-gh-pill--gold soc-gh-tabular">
                            {visitData.host.badgeCount} 枚徽章
                          </span>
                          <span className="soc-gh-pill soc-gh-pill--azure soc-gh-tabular">
                            战力 {visitData.host.totalPower.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="soc-gh-friend-actions">
                      <button
                        type="button"
                        className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--azure"
                        onClick={() => {
                          audio.playSfx('click');
                          onOpenTrainerCard(visitData.host.quwanId);
                        }}
                      >
                        训练师名片
                      </button>
                      <button
                        type="button"
                        className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--parch"
                        onClick={() => {
                          audio.playSfx('click');
                          setTab('friends');
                        }}
                      >
                        返回好友列表
                      </button>
                    </div>
                  </div>

                  {/* Daily Bless Action Bar */}
                  <div className="soc-gh-bless-bar">
                    <span className="soc-gh-bless-lead soc-gh-tabular">
                      <PearlDot size={18} />
                      <span>每日首次拜访送祝福得 +{visitData.blessRewardPearls} 珍珠</span>
                    </span>
                    <div className="soc-gh-bless-actions">
                      {visitData.alreadyBlessedToday ? (
                        <span className="soc-gh-bless-done">
                          今日已送出祝福 ✓（明日再来串门吧！）
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--meadow soc-gh-tabular"
                            disabled={blessBusy}
                            onClick={() => void handleBless('water_farm')}
                          >
                            {blessBusy
                              ? '浇水中...'
                              : `帮菜地浇水 (+${visitData.blessRewardPearls}珍珠)`}
                          </button>
                          <button
                            type="button"
                            className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--gold soc-gh-tabular"
                            disabled={blessBusy}
                            onClick={() => void handleBless('like_home')}
                          >
                            {blessBusy
                              ? '点赞中...'
                              : `点赞小屋 (+${visitData.blessRewardPearls}珍珠)`}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 2-Column Showcase */}
                  <div className="soc-gh-visit-cols">
                    {/* Left: 3x3 Manor Farm Plots */}
                    <div className="soc-gh-parch-card soc-gh-farm-panel">
                      <div className="soc-gh-section-head">
                        <span>庄园菜地实景</span>
                        <span className="soc-gh-tabular">
                          {maturePlotCount} 成熟 / {plantedPlotCount} 种植
                        </span>
                      </div>
                      <div className="soc-gh-farm-grid">
                        {visitPlots.map((plot) => {
                          const hasCrop = Boolean(plot.cropId);
                          const cropName = plot.cropId
                            ? (CROP_VISUAL_META[plot.cropId]?.name ?? '奇妙果实')
                            : '空地';
                          const plotClass = !hasCrop
                            ? 'soc-gh-plot'
                            : plot.mature
                              ? 'soc-gh-plot soc-gh-plot--mature'
                              : 'soc-gh-plot soc-gh-plot--growing';
                          return (
                            <div key={plot.plotId} className={plotClass}>
                              <VisitCropIcon cropId={plot.cropId} mature={plot.mature} size={30} />
                              <span className="soc-gh-plot-name">{cropName}</span>
                              <span className="soc-gh-plot-tag">
                                {!hasCrop ? '待播种' : plot.mature ? '已成熟' : '生长中'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Right: Partner Showcase + Visitor Guestbook */}
                    <div className="soc-gh-visit-right">
                      <div className="soc-gh-parch-card soc-gh-visit-party">
                        <div className="soc-gh-section-head">
                          <span>随身精灵展示</span>
                          <span className="soc-gh-tabular">
                            {visitData.host.partyPreview.length} 只伙伴
                          </span>
                        </div>
                        <div className="soc-gh-visit-party-strip">
                          {Array.from({ length: 6 }, (_, idx) => {
                            const mon = visitData.host.partyPreview[idx];
                            if (!mon) {
                              return (
                                <div
                                  key={`vp-empty-${idx}`}
                                  className="soc-gh-mini-mon"
                                  style={{ opacity: 0.45, minHeight: 54 }}
                                >
                                  <span className="soc-gh-mini-mon-lv">空位</span>
                                </div>
                              );
                            }
                            const sp = getSpecies(mon.speciesId);
                            const displayName = mon.nickname || sp.name;
                            return (
                              <div
                                key={`${mon.speciesId}-${idx}`}
                                className="soc-gh-mini-mon"
                                title={`${displayName} Lv.${mon.level}${mon.isShiny ? ' (异色)' : ''}`}
                              >
                                <PartySpriteImg
                                  speciesId={mon.speciesId}
                                  isShiny={mon.isShiny}
                                  alt={displayName}
                                  className="soc-gh-mini-mon-img"
                                />
                                <span className="soc-gh-mini-mon-lv soc-gh-tabular">
                                  Lv.{mon.level}
                                  {mon.isShiny ? ' ★' : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="soc-gh-parch-card soc-gh-guestbook">
                        <div className="soc-gh-section-head">
                          <span>访客留言簿</span>
                          <span className="soc-gh-tabular">
                            最近 {visitData.visitorLogs.length} 条
                          </span>
                        </div>
                        <div className="soc-gh-guestbook-list">
                          {visitData.visitorLogs.length === 0 ? (
                            <div className="soc-gh-chat-empty">
                              还没有访客足迹，快送出今天第一份祝福吧！
                            </div>
                          ) : (
                            visitData.visitorLogs.map((log) => (
                              <div key={log.id} className="soc-gh-log-row">
                                <span className="soc-gh-log-left">
                                  <button
                                    type="button"
                                    className="soc-gh-log-link"
                                    onClick={() => {
                                      audio.playSfx('click');
                                      onOpenTrainerCard(log.visitorQuwanId);
                                    }}
                                  >
                                    {log.visitorNickname}
                                  </button>
                                  <span
                                    className={`soc-gh-pill ${
                                      log.action === 'water_farm'
                                        ? 'soc-gh-pill--azure'
                                        : 'soc-gh-pill--pink'
                                    }`}
                                  >
                                    {log.action === 'water_farm' ? '帮菜地浇了水' : '点赞了小屋'}
                                  </span>
                                </span>
                                <span className="soc-gh-log-time soc-gh-tabular">
                                  {formatVisitTime(log.createdAt)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </FlashModal>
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

  const activeMeta =
    LEADERBOARD_TABS.find((t) => t.kind === kind) ?? LEADERBOARD_TABS[0];

  const handleRowClick = (entry: LeaderboardEntry) => {
    audio.playSfx('click');
    if (!isAuthenticated) {
      onToast('登录后就能点击查看这位训练师的名片啦！');
      return;
    }
    onOpenTrainerCard(entry.quwanId);
  };

  return (
    <UnifiedModal
      title="趣丸岛全服荣誉榜"
      icon="trophy"
      variant="crimson"
      width={828}
      height={556}
      maxHeight={620}
      onClose={onClose}
      bodyStyle={{
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
      }}
    >
      {/* Top 4 tabs */}
      <div className="soc-gh-tabs">
        <div className="soc-gh-tab-group" role="tablist" aria-label="全服榜单分类">
          {LEADERBOARD_TABS.map((t) => (
            <button
              key={t.kind}
              type="button"
              role="tab"
              aria-selected={kind === t.kind}
              className={`soc-gh-tab${kind === t.kind ? ' soc-gh-tab--active' : ''}`}
              onClick={() => {
                audio.playSfx('cardSnap');
                setKind(t.kind);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="soc-gh-btn soc-gh-btn--sm soc-gh-btn--parch"
          disabled={loading}
          onClick={() => {
            audio.playSfx('click');
            setReloadTick((v) => v + 1);
          }}
        >
          <HandPaintedIcon name="refresh" size={13} color="#2B1203" />
          刷新
        </button>
      </div>

      {/* Ranked Showcase: 2013 Gold / Silver / Bronze Champion Podium + Rank #4+ List */}
      <div className="soc-gh-parch-card soc-gh-lb-table">
        {loading ? (
          <>
            <div className="soc-gh-lb-head">
              <span>排名</span>
              <span>训练师</span>
              <span>徽章</span>
              <span className="soc-gh-lb-head-right">{activeMeta.colTitle}</span>
            </div>
            <div className="soc-gh-lb-rows">
              {[0, 1, 2, 3, 4, 5].map((k) => (
                <div key={k} className="soc-gh-skel" style={{ height: 46 }} />
              ))}
            </div>
          </>
        ) : error ? (
          <div className="soc-gh-empty-box" style={{ border: 'none', borderRadius: 0 }}>
            <HandPaintedIcon name="warningSign" size={30} />
            <div className="soc-gh-empty-text">{error}</div>
            <button
              type="button"
              className="soc-gh-btn soc-gh-btn--gold"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              重新加载
            </button>
          </div>
        ) : !data || data.entries.length === 0 ? (
          <div className="soc-gh-empty-box" style={{ border: 'none', borderRadius: 0 }}>
            <SocialEmptyCrest kind="trophy" />
            <div className="soc-gh-empty-title">荣誉榜虚位以待！</div>
            <div className="soc-gh-empty-text">
              快去培养伙伴、收集图鉴和挑战梦幻之塔，登上趣丸岛全服荣耀领奖台吧！
            </div>
          </div>
        ) : (
          <>
            {/* Gleaming 2013 Gold / Silver / Bronze 3-Step Champion Podium */}
            <div className="w56-podium-stage" aria-label="前三甲荣耀领奖台">
              {([1, 0, 2] as const).map((entryIdx) => {
                const entry = data.entries[entryIdx];
                const medalRank = (entryIdx + 1) as 1 | 2 | 3;
                const tier = medalRank === 1 ? 'gold' : medalRank === 2 ? 'silver' : 'bronze';
                const stepTitle =
                  medalRank === 1 ? '冠军 · 第 1 名' : medalRank === 2 ? '亚军 · 第 2 名' : '季军 · 第 3 名';
                if (!entry) {
                  return (
                    <div
                      key={`podium-empty-${medalRank}`}
                      className="w56-podium-slot"
                      style={{ cursor: 'default', opacity: 0.7 }}
                    >
                      <div className={`w56-podium-card w56-podium-card--${tier}`} style={{ minHeight: 92, justifyContent: 'center' }}>
                        <span className={`w56-podium-crown w56-podium-crown--${tier}`}>
                          <PodiumMedalIcon rank={medalRank} />
                          <span>虚位以待</span>
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 800, opacity: 0.78 }}>等待强者登榜</span>
                      </div>
                      <div className={`w56-podium-step w56-podium-step--${tier}`}>{stepTitle}</div>
                    </div>
                  );
                }
                return (
                  <button
                    key={`${kind}-podium-${entry.quwanId}`}
                    type="button"
                    className="w56-podium-slot"
                    onClick={() => handleRowClick(entry)}
                    title={
                      isAuthenticated
                        ? `点击查看 ${entry.nickname} 的训练师名片`
                        : '登录后可查看训练师名片'
                    }
                  >
                    <div className={`w56-podium-card w56-podium-card--${tier}`}>
                      <span className={`w56-podium-crown w56-podium-crown--${tier}`}>
                        <PodiumMedalIcon rank={medalRank} />
                        <span>{medalRank === 1 ? '全服冠军' : medalRank === 2 ? '荣耀亚军' : '荣耀季军'}</span>
                      </span>
                      <TrainerAvatarBadge
                        gender={entry.gender}
                        costumeId={entry.costumeId}
                        nickname={entry.nickname}
                        online={entry.online}
                        showStatus={entry.online}
                        small={medalRank !== 1}
                      />
                      <span className="w56-podium-name">{entry.nickname}</span>
                      <span className="w56-podium-score">{formatLeaderboardScore(kind, entry)}</span>
                    </div>
                    <div className={`w56-podium-step w56-podium-step--${tier}`}>
                      <span>{stepTitle}</span>
                      <span>· {entry.badgeCount}徽章</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {data.entries.length > 3 ? (
              <>
                <div className="soc-gh-lb-head" style={{ borderRadius: 0 }}>
                  <span>排名</span>
                  <span>训练师</span>
                  <span>徽章</span>
                  <span className="soc-gh-lb-head-right">{activeMeta.colTitle}</span>
                </div>
                <div className="soc-gh-lb-rows">
                  {data.entries.slice(3).map((entry) => (
                    <button
                      key={`${kind}-${entry.quwanId}`}
                      type="button"
                      className="soc-gh-lb-row"
                      onClick={() => handleRowClick(entry)}
                      title={
                        isAuthenticated
                          ? `点击查看 ${entry.nickname} 的训练师名片`
                          : '登录后可查看训练师名片'
                      }
                    >
                      <span className="soc-gh-rank-badge soc-gh-tabular">#{entry.rank}</span>

                      <span className="soc-gh-lb-trainer">
                        <TrainerAvatarBadge
                          gender={entry.gender}
                          costumeId={entry.costumeId}
                          nickname={entry.nickname}
                          online={entry.online}
                          showStatus={entry.online}
                          small
                        />
                        <span className="soc-gh-lb-name-col">
                          <span className="soc-gh-lb-name">{entry.nickname}</span>
                          <span className="soc-gh-lb-qid soc-gh-tabular">#{entry.quwanId}</span>
                        </span>
                      </span>

                      <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                        {entry.badgeCount} 徽章
                      </span>

                      <span className="soc-gh-lb-score soc-gh-tabular">
                        {formatLeaderboardScore(kind, entry)}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '10px 16px',
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#6E3E16',
                  textAlign: 'center',
                }}
              >
                点击上方领奖台训练师可查看 TA 的随身阵容名片 · 继续冒险冲击更高名次吧！
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Bottom My Rank Footer */}
      <div className="soc-gh-lb-footer">
        {!isAuthenticated ? (
          <>
            <span className="soc-gh-lb-footer-left">
              <HandPaintedIcon name="trophy" size={18} />
              <span>你的当前排名：登录后即可登上全服榜单！</span>
            </span>
            <span className="soc-gh-pill soc-gh-pill--wood">游客模式</span>
          </>
        ) : data?.myRank ? (
          <>
            <span className="soc-gh-lb-footer-left">
              <span className="soc-gh-pill soc-gh-pill--wood soc-gh-tabular">
                你的当前排名 · 第 {data.myRank.rank} 名
              </span>
              <span>{data.myRank.nickname}</span>
              <span className="soc-gh-lb-qid soc-gh-tabular">#{data.myRank.quwanId}</span>
              <span className="soc-gh-pill soc-gh-pill--green soc-gh-tabular">
                {data.myRank.badgeCount} 徽章
              </span>
            </span>
            <span className="soc-gh-lb-score soc-gh-tabular">
              {formatLeaderboardScore(kind, data.myRank)}
            </span>
          </>
        ) : (
          <>
            <span className="soc-gh-lb-footer-left">
              <HandPaintedIcon name="trophy" size={18} />
              <span>你的当前排名：继续冒险提升实力，很快就会登上全服荣誉榜！</span>
            </span>
            <span className="soc-gh-pill soc-gh-pill--wood">暂未上榜</span>
          </>
        )}
      </div>
    </UnifiedModal>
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
      className={`soc-gh-chat-drawer${cozyPlacement ? ' soc-gh-chat-drawer--cozy' : ''}`}
      aria-label="聊天记录抽屉"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="soc-gh-chat-head">
        <div className="soc-gh-chat-tabs" role="tablist" aria-label="聊天频道切换">
          {!isPrivateMap && (
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'map'}
              className={`soc-gh-chat-tab${channel === 'map' ? ' soc-gh-chat-tab--active' : ''}`}
              onClick={() => {
                audio.playSfx('cardSnap');
                onChangeChannel('map');
              }}
            >
              同图 ({mapName})
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={isPrivateMap || channel === 'world'}
            className={`soc-gh-chat-tab${isPrivateMap || channel === 'world' ? ' soc-gh-chat-tab--active' : ''}`}
            onClick={() => {
              audio.playSfx('cardSnap');
              onChangeChannel('world');
            }}
          >
            {isPrivateMap ? '世界频道 · 小屋在线' : '世界频道'}
          </button>
        </div>

        <button
          type="button"
          className="soc-gh-chat-close"
          aria-label="收起聊天记录"
          title="收起聊天记录"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <HandPaintedIcon name="close" size={11} color="#1E0B03" />
        </button>
      </div>

      <div ref={listRef} className="soc-gh-chat-body">
        {messages.length === 0 ? (
          <div className="soc-gh-chat-empty">
            {channel === 'map' && isPrivateMap
              ? '当前在专属小屋或庄园内，切换「世界频道」就能和全岛小伙伴聊天啦～'
              : '还没有人说话，在下方输入框发一句打个招呼吧～'}
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = Boolean(selfQuwanId && msg.senderQuwanId === selfQuwanId);
            return (
              <div key={msg.id} className="soc-gh-chat-line">
                <span className="soc-gh-chat-time soc-gh-tabular">
                  {formatChatTime(msg.sentAt)}
                </span>
                {msg.channel === 'world' && <span className="soc-gh-chat-chtag">世界</span>}
                {isSelf || !onClickSender ? (
                  <span
                    className={`soc-gh-chat-sender${isSelf ? ' soc-gh-chat-sender--self' : ''}`}
                  >
                    {msg.senderNickname}
                    {isSelf ? ' (我)' : ''}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="soc-gh-chat-sender"
                    title={`点击查看 ${msg.senderNickname} 的训练师名片`}
                    onClick={() => {
                      audio.playSfx('click');
                      onClickSender(msg.senderQuwanId);
                    }}
                  >
                    {msg.senderNickname}
                  </button>
                )}
                <span className="soc-gh-chat-sep">：</span>
                <span>{msg.text}</span>
              </div>
            );
          })
        )}
      </div>

      {onSendMessage && (
        <div className="soc-gh-chat-compose">
          <input
            type="text"
            className="soc-gh-chat-input"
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
          <button
            type="button"
            className="soc-gh-chat-send-btn"
            onClick={handleComposeSubmit}
          >
            发送
          </button>
        </div>
      )}
    </aside>
  );
};
