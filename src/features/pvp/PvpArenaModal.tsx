import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import type { SaveSlot } from '../../data/types.ts';
import { sendDuelInviteApi } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { pageAccountHeaders } from '../../engine/pageAccount.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { GhibliEmptySlot, UnifiedModal } from '../../components/FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon } from '../../components/Icons.tsx';
import { InlineSpinner } from '../../components/InlineSpinner.tsx';
import type { PvpFairBuildEntry, PvpMode } from '../../../shared/protocol.ts';
import { PvpBattleV2 } from './PvpBattleV2.tsx';
import { PvpBattleView } from './PvpBattleView.tsx';
import { PvpFairTeamBuilder } from './PvpFairTeamBuilder.tsx';
import {
  PvpClientController,
  type PvpClientState,
  type PvpHistoryItem,
  type PvpLeaderboardItem,
  clampCasualPartyForPvp,
  countCasualEvOverflowPets,
  createStandalonePvpTransport,
  fetchCloudFairTeam,
  fetchPvpHistory,
  fetchPvpLeaderboard,
  loadSavedFairTeam,
  saveCloudFairTeam,
  saveFairTeam,
} from './pvpClient.ts';
import { formatDurationZh, formatShortTime } from './pvpCopy.ts';
import '../../styles/pvp-ghibli.css';

export type PvpLobbyTab = 'match' | 'builder' | 'rank' | 'history' | 'friend';

export interface PvpArenaModalProps {
  save: SaveSlot;
  currentUserId?: number | null;
  /** Optional shared controller bound to the app's existing socket in Phase 2. */
  controller?: PvpClientController;
  /** Auto-open a standalone connection when no external `controller` is passed. */
  autoConnectStandalone?: boolean;
  initialMode?: PvpMode;
  initialTab?: PvpLobbyTab;
  /** Optional 6-char room code to auto-fill and join immediately (e.g. from friend duel invite). */
  autoJoinRoomCode?: string;
  /** Optional friend target to auto-create a friend room and dispatch duel invite. */
  autoCreateFriendTarget?: { quwanId: string; nickname: string } | null;
  /** Use the unified V2 PixiJS+GSAP battle stage for live PVP (matches PVE setting; defaults on). */
  v2BattleEnabled?: boolean;
  /** Respect the player's screen shake setting during PVP hits. */
  screenShakeEnabled?: boolean;
  /** Invoked when WebGL/Pixi fails in PVP and falls back to classic PvpBattleView. */
  onFallbackClassic?: () => void;
  /** Flush pending local save to cloud before starting casual_free PVP so server reads latest EVs/party. */
  onFlushSaveBeforePvp?: () => Promise<void>;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

type VisibleLobbyTab = 'match' | 'builder' | 'rank' | 'history';

const SEASON_LABEL = 'S0';
const ARENA_BANNER_PATH = './assets/maps/battle_pvp_arena_ghibli.jpg';

const MODE_DISPLAY: Record<
  PvpMode,
  { title: string; badge: string; desc: string }
> = {
  ranked_fair: {
    title: '公平排位赛',
    badge: '统一 100 级 · 人人公平',
    desc: '所有精灵一样强，自由搭配拿赛季积分！',
  },
  casual_free: {
    title: '自由友谊赛',
    badge: '带自己的伙伴',
    desc: '派出背包里的爱宠切磋，开心玩不扣分！',
  },
};

function normalizeVisibleTab(tab: PvpLobbyTab): VisibleLobbyTab {
  if (tab === 'builder' || tab === 'rank' || tab === 'history') return tab;
  return 'match';
}

function formatTimerClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const MiniSpriteOrb: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  sky?: boolean;
  title?: string;
}> = ({ speciesId, isShiny = false, sky = false, title }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useFallback = failedKey === activeKey;

  const rawPath = getSpriteAssetPath(speciesId, isShiny && !useFallback);
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, useFallback);

  return (
    <span
      className={`pvp-gh-mode-sprite-orb${sky ? ' pvp-gh-mode-sprite-orb--sky' : ''}`}
      title={title}
    >
      <img
        key={`${activeKey}:${useFallback ? 1 : 0}`}
        src={assetUrl(rawPath)}
        alt={title ?? ''}
        width={42}
        height={42}
        draggable={false}
        onError={(e) => {
          if (applyLocalAssetFallback(e.currentTarget)) return;
          if (isShiny && !useFallback) setFailedKey(activeKey);
        }}
        style={{ width: 42, height: 42, objectFit: 'contain', filter: shinyFilter }}
      />
    </span>
  );
};

export const PvpArenaModal: React.FC<PvpArenaModalProps> = ({
  save,
  currentUserId = null,
  controller: externalController,
  autoConnectStandalone = true,
  initialMode = 'ranked_fair',
  initialTab = 'match',
  autoJoinRoomCode: invitationCode,
  autoCreateFriendTarget: invitationTarget = null,
  v2BattleEnabled = true,
  screenShakeEnabled = true,
  onFallbackClassic,
  onFlushSaveBeforePvp,
  onToast,
  onClose,
}) => {
  const internalController = useMemo(() => new PvpClientController(), []);
  const controller = externalController ?? internalController;

  // An invitation belongs to the trainer who opened this screen. Changing
  // both account and connection must not replay it on the new socket.
  const [openingUserId] = useState(currentUserId);
  const sameAccount = currentUserId === openingUserId;
  const autoJoinRoomCode = sameAccount ? invitationCode : undefined;
  const autoCreateFriendTarget = sameAccount ? invitationTarget : null;
  const cleanedAutoJoinCode = useMemo(
    () => (autoJoinRoomCode ? autoJoinRoomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : ''),
    [autoJoinRoomCode],
  );

  const [state, setState] = useState<PvpClientState>(() => controller.getState());
  const [tab, setTab] = useState<VisibleLobbyTab>(() =>
    cleanedAutoJoinCode || autoCreateFriendTarget ? 'match' : normalizeVisibleTab(initialTab),
  );
  const [highlightFriendBar, setHighlightFriendBar] = useState(
    initialTab === 'friend' || Boolean(cleanedAutoJoinCode) || Boolean(autoCreateFriendTarget),
  );
  const [mode, setMode] = useState<PvpMode>(initialMode);
  const [v2BattleFallback, setV2BattleFallback] = useState(false);
  const [fairTeam, setFairTeam] = useState<PvpFairBuildEntry[]>(() => loadSavedFairTeam());
  const fairTeamDirtyRef = useRef(false);
  const fairReadRef = useRef<{
    ready: Promise<boolean>;
    current: () => boolean;
    useLocal: () => void;
    cancel: () => void;
  } | null>(null);
  const fairTeamRef = useRef(fairTeam);
  fairTeamRef.current = fairTeam;
  const fairTeamSyncTimerRef = useRef<number | undefined>(undefined);
  const saveRef = useRef(save);
  saveRef.current = save;
  const onFlushSaveBeforePvpRef = useRef(onFlushSaveBeforePvp);
  onFlushSaveBeforePvpRef.current = onFlushSaveBeforePvp;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const [joinCode, setJoinCode] = useState(cleanedAutoJoinCode);
  const [copiedCode, setCopiedCode] = useState(false);
  const [queueElapsedSec, setQueueElapsedSec] = useState(0);
  const [selectedFriend, setInvitedFriend] = useState<{ quwanId: string; nickname: string } | null>(
    autoCreateFriendTarget,
  );
  const invitedFriend = sameAccount ? selectedFriend : null;
  const [inviteDelivered, setInviteDelivered] = useState<boolean | null>(null);
  const [inviteAttempt, setInviteAttempt] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const autoCreateFiredRef = useRef<string | null>(null);
  const autoJoinFiredRef = useRef<string | null>(null);
  const joinInputRef = useRef<HTMLInputElement | null>(null);

  // Leaderboard state
  const [rankMode, setRankMode] = useState<PvpMode>('ranked_fair');
  const [rankEntries, setRankEntries] = useState<PvpLeaderboardItem[]>([]);
  const [selfRating, setSelfRating] = useState<{
    rating: number;
    wins: number;
    losses: number;
  } | null>(null);
  const [rankLoading, setRankLoading] = useState(false);
  const [rankNotice, setRankNotice] = useState<string | null>(null);

  // History state
  const [historyFilter, setHistoryFilter] = useState<'all' | PvpMode>('all');
  const [historyItems, setHistoryItems] = useState<PvpHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);

  useEffect(() => controller.subscribe(setState), [controller]);

  // Wait only for this visit's initial read. Starting a game never grants
  // permission to overwrite a preset with a default or cached lineup.
  // Establish ownership before any control can accept input.
  useLayoutEffect(() => {
    const account = pageAccountHeaders()['X-Page-Account'];
    let closed = false;
    const current = () => !closed && pageAccountHeaders()['X-Page-Account'] === account;
    if (!sameAccount) setJoinCode('');
    fairTeamDirtyRef.current = false;
    actionBusyRef.current = false;
    setActionBusy(false);

    let useLocal!: () => void;
    const fallback = new Promise<null>((resolve) => { useLocal = () => resolve(null); });
    const deadline = window.setTimeout(useLocal, 3000);
    // The home toolbox is also available to offline demonstration characters.
    const initialTeam = save.isDemoMemory ? Promise.resolve(null) : fetchCloudFairTeam();
    const ready = Promise.race([initialTeam, fallback]).then((team) => {
      window.clearTimeout(deadline);
      if (!team || fairTeamDirtyRef.current || !current()) return false;
      fairTeamRef.current = team;
      setFairTeam(team);
      saveFairTeam(team);
      return true;
    });
    const cancel = () => {
      closed = true;
      useLocal();
    };
    fairReadRef.current = { ready, current, useLocal, cancel };
    return () => {
      cancel();
      window.clearTimeout(fairTeamSyncTimerRef.current);
      fairTeamSyncTimerRef.current = undefined;
    };
  }, [currentUserId, sameAccount, save.isDemoMemory]);

  useEffect(() => {
    if (externalController || !autoConnectStandalone) return;
    const transport = createStandalonePvpTransport(internalController);
    transport.connect();
    return () => transport.disconnect();
  }, [externalController, autoConnectStandalone, internalController]);

  useEffect(() => {
    if (!autoCreateFriendTarget) return;
    setInvitedFriend(autoCreateFriendTarget);
    setTab('match');
    setHighlightFriendBar(true);
  }, [autoCreateFriendTarget]);

  useEffect(() => {
    if (!cleanedAutoJoinCode) return;
    setJoinCode(cleanedAutoJoinCode);
    setTab('match');
    setHighlightFriendBar(true);
  }, [cleanedAutoJoinCode]);

  useEffect(() => {
    if (initialTab !== 'friend' && !cleanedAutoJoinCode && !autoCreateFriendTarget) return;
    setHighlightFriendBar(true);
    const id = window.setTimeout(() => {
      if (!autoCreateFriendTarget) {
        joinInputRef.current?.focus();
      }
    }, 120);
    const clearId = window.setTimeout(() => setHighlightFriendBar(false), 3600);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(clearId);
    };
  }, [initialTab, cleanedAutoJoinCode, autoCreateFriendTarget]);

  useEffect(() => {
    if (!state.queuedAt) {
      setQueueElapsedSec(0);
      return;
    }
    const update = () => {
      setQueueElapsedSec(Math.max(0, Math.floor((Date.now() - state.queuedAt!) / 1000)));
    };
    update();
    const id = window.setInterval(update, 500);
    return () => window.clearInterval(id);
  }, [state.queuedAt]);

  const loadLeaderboard = useCallback(async (targetMode: PvpMode, silent = false) => {
    if (!silent) {
      setRankLoading(true);
      setRankNotice(null);
    }
    try {
      const boardRes = await fetchPvpLeaderboard(targetMode, SEASON_LABEL, 30);
      setRankEntries(boardRes.entries);
      setSelfRating(boardRes.selfRating);
    } catch {
      if (!silent) {
        setRankNotice('现在还没连上排行榜，登录联网后再点刷新就能看到啦！');
      }
    } finally {
      if (!silent) setRankLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (filter: 'all' | PvpMode) => {
    setHistoryLoading(true);
    setHistoryNotice(null);
    try {
      const histRes = await fetchPvpHistory({
        ...(filter === 'all' ? {} : { mode: filter }),
        limit: 25,
      });
      setHistoryItems(histRes.matches);
    } catch {
      setHistoryNotice('现在还没连上战绩记录，登录联网后再点刷新就能查看啦！');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // Quietly refresh player's own rank crest when online
  useEffect(() => {
    if (state.connectionStatus === 'connected' && state.view === 'lobby') {
      void loadLeaderboard(rankMode, true);
    }
  }, [state.connectionStatus, state.view, rankMode, loadLeaderboard]);

  useEffect(() => {
    if (tab === 'rank' && state.view === 'lobby') {
      void loadLeaderboard(rankMode);
    }
  }, [tab, rankMode, state.view, loadLeaderboard]);

  useEffect(() => {
    if (tab === 'history' && state.view === 'lobby') {
      void loadHistory(historyFilter);
    }
  }, [tab, historyFilter, state.view, loadHistory]);

  const isInBattle = state.view === 'battle' && state.snapshot !== null;

  // Prevent accidental Escape exiting an active full-bleed PVP battle
  useEffect(() => {
    if (!isInBattle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (state.snapshot?.phase === 'active') {
        e.preventDefault();
        onToast?.('对战正在进行中，想退出请点右下角「认输」哦！');
      } else {
        e.preventDefault();
        controller.returnToLobby();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, isInBattle, onToast, state.snapshot?.phase]);

  const saveEditedTeam = useCallback(() => {
    window.clearTimeout(fairTeamSyncTimerRef.current);
    fairTeamSyncTimerRef.current = undefined;
    if (!save.isDemoMemory && fairReadRef.current!.current()) void saveCloudFairTeam(fairTeamRef.current);
  }, [save.isDemoMemory]);

  const handleUpdateFairTeam = (next: PvpFairBuildEntry[]) => {
    fairTeamDirtyRef.current = true;
    fairReadRef.current!.useLocal();
    fairTeamRef.current = next;
    setFairTeam(next);
    saveFairTeam(next);
    window.clearTimeout(fairTeamSyncTimerRef.current);
    fairTeamSyncTimerRef.current = window.setTimeout(saveEditedTeam, 450);
  };

  const handleSaveFairTeam = () => {
    fairTeamDirtyRef.current = true;
    fairReadRef.current!.useLocal();
    saveEditedTeam();
    onToast?.('公平排位阵容已保存好啦！');
  };

  const casualOverflowCount = useMemo(() => countCasualEvOverflowPets(save.party), [save.party]);

  const buildPayload = useCallback(
    (targetMode: PvpMode) => {
      const latestSave = saveRef.current;
      if (targetMode === 'ranked_fair') {
        return {
          fairBuilds: fairTeamRef.current,
          nickname: latestSave.playerName,
          slotIndex: latestSave.slotIndex,
        };
      }
      return {
        party: clampCasualPartyForPvp(latestSave.party),
        nickname: latestSave.playerName,
        slotIndex: latestSave.slotIndex,
      };
    },
    [],
  );

  // A room code doesn't specify the mode, so joining needs both lineups.
  const prepareLineup = useCallback(
    async (kind: PvpMode | 'join', send: () => void) => {
      if (actionBusyRef.current) return;
      const read = fairReadRef.current!;
      actionBusyRef.current = true;
      setActionBusy(true);
      try {
        if (kind !== 'casual_free') {
          const loaded = await read.ready;
          if (!read.current()) return;
          if (!loaded && !fairTeamDirtyRef.current) {
            onToastRef.current?.('本次公平对战将使用本机阵容。');
          }
          if (fairTeamSyncTimerRef.current !== undefined) saveEditedTeam();
        }
        if (kind !== 'ranked_fair') await onFlushSaveBeforePvpRef.current?.();
        if (read.current() && controller.getState().connectionStatus === 'connected') send();
      } finally {
        if (read === fairReadRef.current) {
          actionBusyRef.current = false;
          setActionBusy(false);
        }
      }
    },
    [controller, saveEditedTeam],
  );

  const handleStartQueue = (targetMode: PvpMode) => {
    if (targetMode === 'casual_free' && saveRef.current.party.length === 0) {
      onToastRef.current?.('随身背包还没有出战精灵，先去带上伙伴吧！');
      return;
    }
    if (state.connectionStatus !== 'connected') {
      onToastRef.current?.('现在是离线状态，登录联网后就能开始在线对战啦！');
      return;
    }
    return prepareLineup(targetMode, () => {
      audio.playSfx('turnBanner');
      controller.joinQueue({ mode: targetMode, ...buildPayload(targetMode) });
    });
  };

  const handleCreateRoom = useCallback(
    (targetMode: PvpMode, invitee?: string) => {
      if (targetMode === 'casual_free' && saveRef.current.party.length === 0) {
        onToastRef.current?.('随身背包还没有出战精灵！');
        return;
      }
      return prepareLineup(targetMode, () => {
        // A cancelled read has not actually sent the invitation.
        if (invitee) autoCreateFiredRef.current = invitee;
        audio.playSfx('cardSnap');
        controller.createRoom({ mode: targetMode, ...buildPayload(targetMode) });
      });
    },
    [buildPayload, controller, prepareLineup],
  );

  const handleJoinRoom = useCallback(
    (overrideCode?: string) => {
      const targetCode = (overrideCode ?? joinCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (targetCode.length < 4) return;
      return prepareLineup('join', () => {
        if (overrideCode) autoJoinFiredRef.current = targetCode;
        audio.playSfx('cardSnap');
        controller.joinRoom({
          roomCode: targetCode,
          fairBuilds: fairTeamRef.current,
          ...buildPayload('casual_free'),
        });
      });
    },
    [buildPayload, controller, joinCode, prepareLineup],
  );

  // LIVE-#33: Auto-create friend room once when opened via Friend Duel challenge
  useEffect(() => {
    if (!autoCreateFriendTarget) return;
    if (
      state.connectionStatus !== 'connected' ||
      state.view !== 'lobby' ||
      state.createdRoom ||
      state.queuedMode
    ) {
      return;
    }
    if (autoCreateFiredRef.current === autoCreateFriendTarget.quwanId) return;
    void handleCreateRoom(mode, autoCreateFriendTarget.quwanId);
  }, [
    autoCreateFriendTarget,
    handleCreateRoom,
    mode,
    state.connectionStatus,
    state.createdRoom,
    state.queuedMode,
    state.view,
  ]);

  // Both transports use the same invitation endpoint. Room creation alone
  // tells us nothing about whether the friend is still connected.
  const roomCode = state.createdRoom?.roomCode;
  const inviteeId = invitedFriend?.quwanId;
  useEffect(() => {
    if (!roomCode || !inviteeId) return;
    let cancelled = false;
    setInviteDelivered(null);
    void sendDuelInviteApi(inviteeId, roomCode)
      .then(({ delivered }) => {
        if (!cancelled) setInviteDelivered(delivered);
      })
      .catch(() => {
        if (!cancelled) setInviteDelivered(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inviteeId, roomCode, inviteAttempt]);

  // LIVE-#46: Auto-join friend room once when opened from duel invite notification
  useEffect(() => {
    if (cleanedAutoJoinCode.length < 4) return;
    if (
      state.connectionStatus !== 'connected' ||
      state.view !== 'lobby' ||
      state.queuedMode ||
      state.createdRoom
    ) {
      return;
    }
    if (autoJoinFiredRef.current === cleanedAutoJoinCode) return;
    void handleJoinRoom(cleanedAutoJoinCode);
  }, [
    cleanedAutoJoinCode,
    handleJoinRoom,
    state.connectionStatus,
    state.createdRoom,
    state.queuedMode,
    state.view,
  ]);

  const handleCopyCode = async (code: string) => {
    audio.playSfx('coin');
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      onToast?.(`已复制房间号：${code}`);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      onToast?.(`好友房间号：${code}（发给小伙伴就能一起打！）`);
    }
  };

  const handleRequestClose = () => {
    if (state.view === 'battle' && state.snapshot?.phase === 'active') {
      onToast?.('对战仍在进行中！若想退出，请先在右下角点击「认输」。');
      return;
    }
    if (state.queuedMode) {
      controller.leaveQueue();
    }
    if (state.createdRoom) {
      controller.leaveRoom(state.createdRoom.roomId);
    }
    if (fairTeamSyncTimerRef.current !== undefined) saveEditedTeam();
    fairReadRef.current!.cancel();
    onClose();
  };

  // Full-bleed 1280x720 colosseum when inside a live PVP battle (V2 PixiJS+GSAP unified with PVE, classic fallback)
  if (isInBattle && state.snapshot) {
    const handlePlayAgain = () => {
      const lastMode = state.snapshot?.mode ?? mode;
      controller.returnToLobby();
      setMode(lastMode);
      setTab('match');
      void handleStartQueue(lastMode);
    };

    if (v2BattleEnabled && !v2BattleFallback) {
      return (
        <PvpBattleV2
          snapshot={state.snapshot}
          lastTurnResolution={state.lastTurnResolution}
          connectionStatus={state.connectionStatus}
          battleLog={state.battleLog}
          lastMatchEnd={state.lastMatchEnd}
          pendingAction={state.pendingAction}
          opponentDisconnectedUntil={state.opponentDisconnectedUntil}
          serverTimeOffsetMs={state.serverTimeOffsetMs}
          errorMessage={state.errorMessage}
          screenShakeEnabled={screenShakeEnabled}
          onAction={(action, idx) => controller.submitAction(action, idx)}
          onReconnect={() => controller.requestReconnect(state.snapshot?.roomId)}
          onReturnToLobby={() => controller.returnToLobby()}
          onPlayAgain={handlePlayAgain}
          onClearError={() => controller.clearError()}
          onStageError={() => {
            setV2BattleFallback(true);
            onFallbackClassic?.();
            onToast?.('当前设备图形环境受限，竞技场已自动切回经典轻量战斗画面。');
          }}
        />
      );
    }

    return (
      <PvpBattleView
        snapshot={state.snapshot}
        connectionStatus={state.connectionStatus}
        battleLog={state.battleLog}
        lastMatchEnd={state.lastMatchEnd}
        pendingAction={state.pendingAction}
        opponentDisconnectedUntil={state.opponentDisconnectedUntil}
        serverTimeOffsetMs={state.serverTimeOffsetMs}
        errorMessage={state.errorMessage}
        screenShakeEnabled={screenShakeEnabled}
        onAction={(action, idx) => controller.submitAction(action, idx)}
        onReconnect={() => controller.requestReconnect(state.snapshot?.roomId)}
        onReturnToLobby={() => controller.returnToLobby()}
        onPlayAgain={handlePlayAgain}
        onClearError={() => controller.clearError()}
      />
    );
  }

  const isConnected = state.connectionStatus === 'connected';
  const isConnecting = state.connectionStatus === 'connecting';
  const connText = isConnected ? '在线对战 · 已连接' : isConnecting ? '正在连线…' : '离线模式';
  const connDotMod = isConnected
    ? 'pvp-gh-dot--ok'
    : isConnecting
      ? 'pvp-gh-dot--warn'
      : 'pvp-gh-dot--bad';

  return (
    <UnifiedModal
      modalId="pvp"
      variant="wood_parchment"
      title="趣丸竞技场"
      icon="challenge"
      width={1040}
      height={636}
      maxHeight={644}
      onClose={handleRequestClose}
      headerRight={
        <span className="pvp-gh-conn-pill">
          <span className={`pvp-gh-dot ${connDotMod}`} />
          {connText}
        </span>
      }
      footer={
        <>
          <span style={{ color: '#FFF0C6', fontSize: 13, fontWeight: 800 }}>
            {SEASON_LABEL} 赛季 · 每回合 20 秒出招 · 掉线 30 秒内可重连
          </span>
          <span style={{ color: '#FFE685', fontSize: 13, fontWeight: 900 }}>
            训练师：{save.playerName}（趣丸号 {save.quwanId}）
          </span>
        </>
      }
      bodyStyle={{
        padding: '12px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        overflow: 'hidden',
      }}
    >
      <div className="pvp-gh-lobby-root">
        {/* Scenic Hero Banner Strip on Lobby Overview (hidden in Builder to give sprites generous space) */}
        {tab === 'match' && (
          <div className="pvp-gh-hero">
            <img
              src={assetUrl(ARENA_BANNER_PATH)}
              alt=""
              draggable={false}
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              className="pvp-gh-hero-img"
            />
            <div className="pvp-gh-hero-scrim" aria-hidden="true" />
            <div className="pvp-gh-hero-content">
              <div className="pvp-gh-hero-left">
                <div className="pvp-gh-hero-crest">
                  <HandPaintedIcon name="trophy" size={30} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="pvp-gh-hero-title">欢迎来到趣丸竞技场！</div>
                  <div className="pvp-gh-hero-sub">
                    选好对战玩法，和好朋友来一场开心公平的在线对战吧！
                  </div>
                </div>
              </div>

              <div className="pvp-gh-hero-badge">
                <SpriteBallIcon size={30} variant="normal" />
                <div>
                  <div className="pvp-gh-hero-badge-k">{SEASON_LABEL} 赛季积分</div>
                  <div className="pvp-gh-hero-badge-v pvp-gh-num">
                    {selfRating
                      ? `${selfRating.rating} 分`
                      : isConnected
                        ? '随时开战'
                        : '自由配队'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4 Big Folder / Pill Tabs */}
        <nav className="pvp-gh-tabs" aria-label="竞技场分页">
          {(
            [
              { id: 'match', label: '开始对战', icon: 'sword' },
              { id: 'builder', label: '公平配队', icon: 'sparkle', count: `${fairTeam.length}只` },
              { id: 'rank', label: '排行榜', icon: 'trophy' },
              { id: 'history', label: '战绩', icon: 'book' },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={`pvp-gh-tab${active ? ' pvp-gh-tab--active' : ''}`}
                onClick={() => {
                  audio.playSfx('pageTurn');
                  controller.clearError();
                  setTab(item.id);
                }}
              >
                <HandPaintedIcon name={item.icon} size={18} />
                <span>{item.label}</span>
                {'count' in item && item.count && (
                  <span className="pvp-gh-tab-count pvp-gh-num">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Warm Encouraging Parchment Notice for Error or Offline/Guest */}
        {state.errorMessage ? (
          <div className="pvp-gh-notice pvp-gh-notice--alert" role="status">
            <span className="pvp-gh-notice-text">
              <HandPaintedIcon name="warningSign" size={18} />
              <span>
                {state.errorMessage}
                {state.validationIssues.length > 1
                  ? `（还有 ${state.validationIssues.length - 1} 处可以调整）`
                  : ''}
              </span>
            </span>
            <button
              type="button"
              className="pvp-gh-notice-btn"
              onClick={() => {
                audio.playSfx('click');
                controller.clearError();
              }}
            >
              知道了
            </button>
          </div>
        ) : !isConnected && tab === 'match' ? (
          <div className="pvp-gh-notice" role="status">
            <span className="pvp-gh-notice-text">
              {isConnecting ? (
                <InlineSpinner size={14} tone="ink" />
              ) : (
                <HandPaintedIcon name="sun" size={18} />
              )}
              <span>
                {isConnecting
                  ? '正在连接在线对战大厅，请稍等几秒…你也可以先逛逛公平配队！'
                  : '现在是离线/游客状态，先去「公平配队」挑好梦想阵容吧！登录联网后就能马上匹配～'}
              </span>
            </span>
            <button
              type="button"
              className="pvp-gh-notice-btn"
              onClick={() => {
                audio.playSfx('cardSnap');
                setTab('builder');
              }}
            >
              去公平配队 ›
            </button>
          </div>
        ) : null}

        {/* ==================== Tab 1: 开始对战 ==================== */}
        {tab === 'match' && (
          <div className="pvp-gh-match-wrap">
            {state.queuedMode ? (
              <div className="pvp-gh-searching-card" role="status" aria-live="polite">
                <div className="pvp-gh-compass-wrap" aria-hidden="true">
                  <div className="pvp-gh-compass-glow" />
                  <svg className="pvp-gh-compass-ring" viewBox="0 0 112 112">
                    <circle
                      cx="56"
                      cy="56"
                      r="50"
                      fill="none"
                      stroke="#8E4A20"
                      strokeWidth="5"
                    />
                    <circle
                      cx="56"
                      cy="56"
                      r="43"
                      fill="none"
                      stroke="#F5B82E"
                      strokeWidth="2.5"
                    />
                    <polygon points="56,1 62,14 50,14" fill="#FFE866" stroke="#1E0B03" strokeWidth="1.8" />
                    <polygon points="56,111 62,98 50,98" fill="#F5B82E" stroke="#1E0B03" strokeWidth="1.8" />
                    <polygon points="1,56 14,50 14,62" fill="#F5B82E" stroke="#1E0B03" strokeWidth="1.8" />
                    <polygon points="111,56 98,50 98,62" fill="#F5B82E" stroke="#1E0B03" strokeWidth="1.8" />
                  </svg>
                  <div className="pvp-gh-compass-ball">
                    <SpriteBallIcon size={58} variant="normal" />
                  </div>
                </div>

                <div className="pvp-gh-searching-title">
                  正在寻找【{MODE_DISPLAY[state.queuedMode].title}】小伙伴…
                </div>
                <div className="pvp-gh-searching-timer pvp-gh-num">
                  <span>已等待 {formatTimerClock(queueElapsedSec)}</span>
                  <span>·</span>
                  <span>排队 {state.queueSize} 人</span>
                </div>
                <div className="pvp-gh-searching-sub">
                  找到实力相近的训练师就会立刻开场，先深呼吸准备一下吧！
                </div>
                <button
                  type="button"
                  className="pvp-gh-btn pvp-gh-btn--crimson"
                  style={{ height: 48, padding: '0 34px', fontSize: 18 }}
                  onClick={() => {
                    audio.playSfx('click');
                    controller.leaveQueue();
                  }}
                >
                  取消匹配
                </button>
              </div>
            ) : (
              <>
                {/* Two Big Joyful Illustrated Mode Cards Side-by-Side */}
                <div className="pvp-gh-mode-grid">
                  {(['ranked_fair', 'casual_free'] as const).map((track) => {
                    const info = MODE_DISPLAY[track];
                    const selected = mode === track;
                    const isCasual = track === 'casual_free';
                    const previewList = isCasual
                      ? save.party.slice(0, 6).map((pet) => ({
                          key: pet.uid,
                          speciesId: pet.displaySpeciesId ?? pet.speciesId,
                          isShiny: pet.isShiny,
                          name: pet.nickname || getSpecies(pet.speciesId).name,
                        }))
                      : fairTeam.slice(0, 6).map((entry, idx) => ({
                          key: `${entry.speciesId}_${idx}`,
                          speciesId: entry.speciesId,
                          isShiny: Boolean(entry.isShiny),
                          name: getSpecies(entry.speciesId).name,
                        }));

                    return (
                      <div
                        key={track}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected}
                        className={[
                          'pvp-gh-mode-card',
                          isCasual ? 'pvp-gh-mode-card--casual' : '',
                          selected ? 'pvp-gh-mode-card--selected' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setMode(track);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            audio.playSfx('cardSnap');
                            setMode(track);
                          }
                        }}
                      >
                        <div>
                          <div className="pvp-gh-mode-head">
                            <span className="pvp-gh-mode-title-row">
                              <HandPaintedIcon
                                name={isCasual ? 'heart' : 'trophy'}
                                size={24}
                              />
                              <span className="pvp-gh-mode-title">{info.title}</span>
                              <span
                                className={`pvp-gh-mode-pill${isCasual ? ' pvp-gh-mode-pill--sky' : ''}`}
                              >
                                {info.badge}
                              </span>
                            </span>
                            {selected && (
                              <span className="pvp-gh-mode-check">
                                <HandPaintedIcon name="check" size={13} color="#FFFFFF" />
                                已选
                              </span>
                            )}
                          </div>
                          <div className="pvp-gh-mode-desc" style={{ marginTop: 6 }}>
                            {info.desc}
                          </div>
                        </div>

                        <div className="pvp-gh-mode-sprites" aria-label="当前出战队伍预览">
                          {previewList.length === 0 ? (
                            <span className="pvp-gh-mode-sprite-more">
                              背包里还没有精灵，先去带上伙伴吧！
                            </span>
                          ) : (
                            previewList.map((p) => (
                              <MiniSpriteOrb
                                key={p.key}
                                speciesId={p.speciesId}
                                isShiny={p.isShiny}
                                sky={isCasual}
                                title={p.name}
                              />
                            ))
                          )}
                        </div>

                        <div className="pvp-gh-mode-foot">
                          <span className="pvp-gh-num">
                            {isCasual
                              ? `背包阵容：${save.party.length}/6 位伙伴${
                                  casualOverflowCount > 0 ? '（入场自动折算）' : ''
                                }`
                              : `公平阵容：${fairTeam.length}/6 位伙伴`}
                          </span>
                          {!isCasual ? (
                            <button
                              type="button"
                              className="pvp-gh-mode-link"
                              onClick={(e) => {
                                e.stopPropagation();
                                audio.playSfx('pageTurn');
                                setTab('builder');
                              }}
                            >
                              调整配队 ›
                            </button>
                          ) : (
                            <span style={{ fontSize: 12.5, color: '#9CEBFF', fontWeight: 900 }}>
                              保留异色与皇冠
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* One Huge Golden CTA Button */}
                <div className="pvp-gh-cta-row">
                  <button
                    type="button"
                    className={`pvp-gh-cta-main${isConnected && !actionBusy ? ' pvp-gh-cta-main--ready' : ''}`}
                    disabled={!isConnected || actionBusy}
                    onClick={() => void handleStartQueue(mode)}
                  >
                    <HandPaintedIcon name="sword" size={22} />
                    <span>{actionBusy ? '正在同步阵容…' : '开始匹配！'}</span>
                  </button>
                  <button
                    type="button"
                    className="pvp-gh-cta-side"
                    disabled={!isConnected}
                    title="如果刚才掉线了，点这里回到进行中的对战"
                    onClick={() => {
                      audio.playSfx('click');
                      controller.requestReconnect();
                    }}
                  >
                    <HandPaintedIcon name="refresh" size={16} />
                    回到对局
                  </button>
                </div>

                {/* Clean Compact 好友房 Bar (with pulsing Friend Duel Waiting Card when inviting a friend!) */}
                <div
                  className={[
                    'pvp-gh-friend-bar',
                    highlightFriendBar ? 'pvp-gh-friend-bar--highlight' : '',
                    state.createdRoom && invitedFriend ? 'pvp-gh-friend-bar--inviting' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className="pvp-gh-friend-label">
                    <span className="pvp-gh-friend-title">
                      <HandPaintedIcon name="star" size={17} />
                      {state.createdRoom && invitedFriend
                        ? `约战等待中 · ${invitedFriend.nickname}`
                        : '好友房'}
                    </span>
                    <span className="pvp-gh-friend-sub">
                      {state.createdRoom && invitedFriend
                        ? inviteDelivered === null
                          ? '正在发送约战邀请…'
                          : inviteDelivered
                            ? '已发出邀请，等待好友加入…'
                            : '邀请未送达，可以复制房号给好友。'
                        : state.createdRoom
                          ? `等待加入 · ${MODE_DISPLAY[state.createdRoom.mode].title}`
                          : cleanedAutoJoinCode && actionBusy
                            ? `正在自动加入好友约战房 ${cleanedAutoJoinCode}…`
                            : `按当前「${MODE_DISPLAY[mode].title}」规则约战`}
                    </span>
                  </div>

                  {state.createdRoom ? (
                    <div className="pvp-gh-friend-controls">
                      <div className="pvp-gh-code-slab pvp-gh-num" aria-label="好友房间号">
                        {state.createdRoom.roomCode}
                      </div>
                      <button
                        type="button"
                        className="pvp-gh-btn pvp-gh-btn--azure"
                        onClick={() => void handleCopyCode(state.createdRoom!.roomCode)}
                      >
                        <HandPaintedIcon
                          name={copiedCode ? 'check' : 'exportScroll'}
                          size={16}
                          color="#FFFFFF"
                        />
                        {copiedCode ? '已复制' : '复制房号'}
                      </button>
                      {invitedFriend && (
                        <button
                          type="button"
                          className="pvp-gh-btn pvp-gh-btn--gold"
                          disabled={inviteDelivered === null}
                          onClick={() => setInviteAttempt((attempt) => attempt + 1)}
                        >
                          {inviteDelivered === null ? '发送中…' : '再次提醒'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="pvp-gh-btn pvp-gh-btn--crimson"
                        onClick={() => {
                          audio.playSfx('click');
                          controller.leaveRoom(state.createdRoom!.roomId);
                          setInvitedFriend(null);
                          setInviteDelivered(null);
                        }}
                      >
                        {invitedFriend ? '取消约战' : '关闭房间'}
                      </button>
                    </div>
                  ) : (
                    <div className="pvp-gh-friend-controls">
                      <button
                        type="button"
                        className="pvp-gh-btn pvp-gh-btn--gold"
                        disabled={!isConnected || actionBusy}
                        onClick={() => void handleCreateRoom(mode)}
                      >
                        {actionBusy && invitedFriend ? '建房中…' : '创建房间'}
                      </button>
                      <span className="pvp-gh-friend-or">或</span>
                      <input
                        ref={joinInputRef}
                        type="text"
                        maxLength={10}
                        value={joinCode}
                        onChange={(e) =>
                          setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && joinCode.length >= 4 && isConnected && !actionBusy) {
                            void handleJoinRoom();
                          }
                        }}
                        placeholder="输入 6 位房间号"
                        aria-label="好友房间号"
                        className="pvp-gh-code-input pvp-gh-num"
                      />
                      <button
                        type="button"
                        className="pvp-gh-btn pvp-gh-btn--meadow"
                        disabled={!isConnected || actionBusy || joinCode.length < 4}
                        onClick={() => void handleJoinRoom()}
                      >
                        {actionBusy && joinCode.length >= 4 ? '加入中…' : '加入房间'}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== Tab 2: 公平配队 ==================== */}
        {tab === 'builder' && (
          <PvpFairTeamBuilder
            team={fairTeam}
            onChangeTeam={handleUpdateFairTeam}
            onSaveTeam={handleSaveFairTeam}
            onStartMatch={() => {
              setMode('ranked_fair');
              setTab('match');
              if (isConnected) {
                void handleStartQueue('ranked_fair');
              } else {
                if (fairTeamSyncTimerRef.current !== undefined) saveEditedTeam();
                onToast?.('登录联网后点「开始匹配！」就能开战～');
              }
            }}
          />
        )}

        {/* ==================== Tab 3: 排行榜 ==================== */}
        {tab === 'rank' && (
          <div className="pvp-gh-list-wrap">
            <div className="pvp-gh-list-toolbar">
              <div className="pvp-gh-pill-group" role="group" aria-label="选择排行榜赛道">
                <button
                  type="button"
                  className={`pvp-gh-pill${rankMode === 'ranked_fair' ? ' pvp-gh-pill--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setRankMode('ranked_fair');
                  }}
                >
                  <HandPaintedIcon name="trophy" size={14} />
                  {SEASON_LABEL} 公平排位榜
                </button>
                <button
                  type="button"
                  className={`pvp-gh-pill${rankMode === 'casual_free' ? ' pvp-gh-pill--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setRankMode('casual_free');
                  }}
                >
                  <HandPaintedIcon name="heart" size={14} />
                  {SEASON_LABEL} 自由友谊榜
                </button>
                {selfRating && (
                  <span className="pvp-gh-self-stat pvp-gh-num">
                    我的积分 {selfRating.rating} · {selfRating.wins}胜 {selfRating.losses}负
                  </span>
                )}
              </div>

              <button
                type="button"
                className="pvp-gh-btn pvp-gh-btn--wood pvp-gh-btn--sm"
                disabled={rankLoading}
                onClick={() => {
                  audio.playSfx('click');
                  void loadLeaderboard(rankMode);
                }}
              >
                {rankLoading ? (
                  <InlineSpinner size={14} tone="gold" />
                ) : (
                  <HandPaintedIcon name="refresh" size={14} />
                )}
                {rankLoading ? '刷新中…' : '刷新榜单'}
              </button>
            </div>

            {rankNotice && (
              <div className="pvp-gh-notice" role="status">
                <span className="pvp-gh-notice-text">
                  <HandPaintedIcon name="sun" size={17} />
                  {rankNotice}
                </span>
              </div>
            )}

            <div className="pvp-gh-card-scroll" aria-label="排行榜列表">
              {rankEntries.length === 0 ? (
                <div className="pvp-gh-empty-panel">
                  <HandPaintedIcon name="trophy" size={44} />
                  <div className="pvp-gh-empty-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {rankLoading && <InlineSpinner size={14} tone="ink" />}
                    <span>{rankLoading ? '正在打开荣誉榜…' : '暂时还没有上榜训练师'}</span>
                  </div>
                  <div className="pvp-gh-empty-sub">
                    {rankLoading
                      ? '马上就好，请稍等一下！'
                      : '快去赢下第一场在线对战，把你的名字写到榜首吧！'}
                  </div>
                </div>
              ) : (
                rankEntries.map((row) => {
                  const isSelf = currentUserId !== null && row.userId === currentUserId;
                  const medalMod =
                    row.rank === 1
                      ? 'pvp-gh-medal--gold'
                      : row.rank === 2
                        ? 'pvp-gh-medal--silver'
                        : row.rank === 3
                          ? 'pvp-gh-medal--bronze'
                          : 'pvp-gh-medal--normal';
                  return (
                    <div
                      key={row.userId}
                      className={`pvp-gh-rank-card${isSelf ? ' pvp-gh-rank-card--self' : ''}`}
                    >
                      <div className="pvp-gh-rank-left">
                        <span className={`pvp-gh-medal ${medalMod} pvp-gh-num`}>
                          {row.rank <= 3 ? (
                            <HandPaintedIcon
                              name={row.rank === 1 ? 'trophy' : 'star'}
                              size={16}
                            />
                          ) : (
                            row.rank
                          )}
                        </span>
                        <span className="pvp-gh-rank-name">
                          第 {row.rank} 名 · {row.nickname}
                        </span>
                        {isSelf && <span className="pvp-gh-self-tag">我</span>}
                      </div>

                      <div className="pvp-gh-rank-right pvp-gh-num">
                        <span className="pvp-gh-score-pill">积分 {row.rating}</span>
                        <span className="pvp-gh-wl-pill">
                          {row.wins} 胜 / {row.losses} 负
                        </span>
                        <span className="pvp-gh-wl-pill">胜率 {row.winRate.toFixed(0)}%</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ==================== Tab 4: 战绩 ==================== */}
        {tab === 'history' && (
          <div className="pvp-gh-list-wrap">
            <div className="pvp-gh-list-toolbar">
              <div className="pvp-gh-pill-group" role="group" aria-label="筛选对战记录">
                {(
                  [
                    { id: 'all', label: '全部记录' },
                    { id: 'ranked_fair', label: '公平排位' },
                    { id: 'casual_free', label: '自由友谊' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pvp-gh-pill${
                      historyFilter === opt.id ? ' pvp-gh-pill--active' : ''
                    }`}
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setHistoryFilter(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="pvp-gh-btn pvp-gh-btn--wood pvp-gh-btn--sm"
                disabled={historyLoading}
                onClick={() => {
                  audio.playSfx('click');
                  void loadHistory(historyFilter);
                }}
              >
                {historyLoading ? (
                  <InlineSpinner size={14} tone="gold" />
                ) : (
                  <HandPaintedIcon name="refresh" size={14} />
                )}
                {historyLoading ? '刷新中…' : '刷新战绩'}
              </button>
            </div>

            {historyNotice && (
              <div className="pvp-gh-notice" role="status">
                <span className="pvp-gh-notice-text">
                  <HandPaintedIcon name="sun" size={17} />
                  {historyNotice}
                </span>
              </div>
            )}

            <div className="pvp-gh-card-scroll" aria-label="近期战绩列表">
              {historyItems.length === 0 ? (
                <GhibliEmptySlot style={{ flex: 1, minHeight: 200, gap: 10 }}>
                  <HandPaintedIcon name="book" size={42} />
                  <span className="pvp-gh-empty-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {historyLoading && <InlineSpinner size={14} tone="ink" />}
                    <span>{historyLoading ? '正在翻开战绩本…' : '还没有对战记录'}</span>
                  </span>
                  <span className="pvp-gh-empty-sub">
                    {historyLoading
                      ? '马上就好，请稍等一下！'
                      : '打完一局在线对战后，这里会记录精彩瞬间！'}
                  </span>
                </GhibliEmptySlot>
              ) : (
                historyItems.map((m) => {
                  const isParticipant =
                    currentUserId !== null &&
                    (m.p1UserId === currentUserId || m.p2UserId === currentUserId);
                  const isDraw = m.winnerUserId === null;
                  const selfWon = isParticipant && m.winnerUserId === currentUserId;
                  const winnerName =
                    m.winnerUserId === null
                      ? '平局'
                      : m.winnerUserId === m.p1UserId
                        ? m.p1Nickname
                        : m.p2Nickname;

                  const outcomeClass = isDraw
                    ? 'pvp-gh-outcome-pill--draw'
                    : isParticipant
                      ? selfWon
                        ? 'pvp-gh-outcome-pill--win'
                        : 'pvp-gh-outcome-pill--loss'
                      : 'pvp-gh-outcome-pill--crown';
                  const outcomeText = isDraw
                    ? '平局'
                    : isParticipant
                      ? selfWon
                        ? '胜利'
                        : '惜败'
                      : `${winnerName} 胜`;

                  return (
                    <div
                      key={m.id}
                      className={`pvp-gh-rank-card${
                        isParticipant ? ' pvp-gh-rank-card--self' : ''
                      }`}
                    >
                      <div className="pvp-gh-rank-left">
                        <span className={`pvp-gh-outcome-pill ${outcomeClass}`}>
                          {outcomeText}
                        </span>
                        <span className="pvp-gh-rank-name">
                          {m.p1Nickname} 对战 {m.p2Nickname}
                        </span>
                      </div>

                      <div className="pvp-gh-rank-right pvp-gh-num">
                        <span className="pvp-gh-wl-pill">
                          {m.mode === 'ranked_fair' ? '公平排位' : '自由友谊'}
                        </span>
                        <span className="pvp-gh-wl-pill">
                          {m.turns} 回合 · {formatDurationZh(m.durationMs)}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 800, color: '#6E3E16' }}>
                          {formatShortTime(m.createdAt)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </UnifiedModal>
  );
};
