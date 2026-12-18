import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import type { SaveSlot } from '../../data/types.ts';
import { sendDuelInviteApi } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { pageAccountHeaders } from '../../engine/pageAccount.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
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
import { V2EmptyState, V2GameButton, V2ModalFrame, V2TabsBar } from '../../v2/kit/V2SurfaceKit.tsx';
import '../../styles/adventure-panels.css';
import './arena-panels.css';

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

const MODE_DISPLAY: Record<PvpMode, { title: string; badge: string; desc: string }> = {
  ranked_fair: {
    title: '公平排位赛',
    badge: '统一 100 级 · 人人公平',
    desc: '自由搭配招式与性格，赢取赛季积分。',
  },
  casual_free: {
    title: '自由友谊赛',
    badge: '带自己的伙伴',
    desc: '派出随身伙伴，保留异色与皇冠。',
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
  alt: string;
}> = ({ speciesId, isShiny = false, alt }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useFallback = failedKey === activeKey;

  const rawPath = getSpriteAssetPath(speciesId, isShiny && !useFallback);
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, useFallback);

  return (
    <img
      key={`${activeKey}:${useFallback ? 1 : 0}`}
      src={assetUrl(rawPath)}
      alt={alt}
      width={42}
      height={42}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && !useFallback) setFailedKey(activeKey);
      }}
      style={{ width: 42, height: 42, objectFit: 'contain', filter: shinyFilter }}
    />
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
    () =>
      autoJoinRoomCode
        ? autoJoinRoomCode
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
        : '',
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
    const fallback = new Promise<null>((resolve) => {
      useLocal = () => resolve(null);
    });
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

  const buildPayload = useCallback((targetMode: PvpMode) => {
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
  }, []);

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
      const targetCode = (overrideCode ?? joinCode)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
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
  const room = state.createdRoom;
  return (
    <V2ModalFrame
      modalId="pvp"
      heading="趣丸竞技场"
      width={1070}
      height={618}
      quota={connText}
      onClose={handleRequestClose}
    >
      <div className="isle-stack ring-lobby">
        <V2TabsBar
          label="竞技场分页"
          tabs={[
            { id: 'match', label: '开始对战' },
            { id: 'builder', label: '公平配队' },
            { id: 'rank', label: '排行榜' },
            { id: 'history', label: '战绩' },
          ]}
          value={tab}
          onChange={(next) => {
            audio.playSfx('pageTurn');
            controller.clearError();
            setTab(next);
          }}
        />
        {state.errorMessage && (
          <div className="isle-row isle-alert" role="status">
            {state.errorMessage}
            {state.validationIssues.length > 1 && `（还有 ${state.validationIssues.length - 1} 处可以调整）`}
            <V2GameButton className="isle-compact" tone="wood" onClick={() => controller.clearError()}>
              知道了
            </V2GameButton>
          </div>
        )}
        {tab === 'match' &&
          (state.queuedMode ? (
            <V2EmptyState
              heading={`正在寻找${MODE_DISPLAY[state.queuedMode].title}的对手…`}
              icon="./assets/v2/overworld/hud_world_compass.png"
              hint={`已等待 ${formatTimerClock(queueElapsedSec)} · 排队 ${state.queueSize} 人`}
              action={
                <V2GameButton tone="wood" onClick={() => controller.leaveQueue()}>
                  取消匹配
                </V2GameButton>
              }
            />
          ) : (
            <div className="isle-stack ring-match">
              <div className="ring-scenery">
                <img
                  src={assetUrl(ARENA_BANNER_PATH)}
                  alt=""
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
                <b>
                  {SEASON_LABEL} 赛季{selfRating && ` · ${selfRating.rating} 分`}
                </b>
              </div>
              <div className="ring-grid">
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
                    <button
                      key={track}
                      type="button"
                      aria-pressed={selected}
                      className="isle-tile"
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        setMode(track);
                      }}
                    >
                      <span className="isle-row">
                        <b>{info.title}</b>
                        <small>
                          {info.badge}
                          {isCasual && casualOverflowCount > 0 && ' · 入场折算'}
                        </small>
                      </span>
                      <span className="ring-party" aria-label="当前出战队伍预览">
                        {previewList.map((p) => (
                          <MiniSpriteOrb
                            key={p.key}
                            speciesId={p.speciesId}
                            isShiny={p.isShiny}
                            alt={p.name}
                          />
                        ))}
                        {!previewList.length && <small>先带上伙伴吧！</small>}
                      </span>
                      <small>{info.desc}</small>
                    </button>
                  );
                })}
              </div>
              {!room && (
                <div className="isle-actions">
                  <V2GameButton
                    tone="wood"
                    disabled={!isConnected}
                    onClick={() => controller.requestReconnect()}
                  >
                    回到对局
                  </V2GameButton>
                  <V2GameButton disabled={!isConnected || actionBusy} onClick={() => handleStartQueue(mode)}>
                    {actionBusy
                      ? '正在同步阵容…'
                      : isConnected
                        ? '开始匹配！'
                        : isConnecting
                          ? '正在连线…'
                          : '登录后匹配'}
                  </V2GameButton>
                  <V2GameButton tone="wood" onClick={() => setTab('builder')}>
                    调整配队
                  </V2GameButton>
                </div>
              )}
              <div className="isle-tile isle-person ring-room" data-chosen={highlightFriendBar || !!room}>
                <div className="isle-stack">
                  <b>{room && invitedFriend ? `约战等待中 · ${invitedFriend.nickname}` : '好友房'}</b>
                  <small>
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
                  </small>
                </div>
                {room ? (
                  <>
                    <strong aria-label="好友房间号">{room.roomCode}</strong>
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      onClick={() => handleCopyCode(room.roomCode)}
                    >
                      {copiedCode ? '已复制' : '复制房号'}
                    </V2GameButton>
                    {invitedFriend && (
                      <V2GameButton
                        className="isle-compact"
                        disabled={inviteDelivered === null}
                        onClick={() => setInviteAttempt((attempt) => attempt + 1)}
                      >
                        {inviteDelivered === null ? '发送中…' : '再次提醒'}
                      </V2GameButton>
                    )}
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      onClick={() => {
                        controller.leaveRoom(room.roomId);
                        setInvitedFriend(null);
                        setInviteDelivered(null);
                      }}
                    >
                      {invitedFriend ? '取消约战' : '关闭房间'}
                    </V2GameButton>
                  </>
                ) : (
                  <>
                    <V2GameButton
                      className="isle-compact"
                      tone="wood"
                      disabled={!isConnected || actionBusy}
                      onClick={() => handleCreateRoom(mode)}
                    >
                      {actionBusy && invitedFriend ? '建房中…' : '创建房间'}
                    </V2GameButton>
                    <input
                      ref={joinInputRef}
                      type="text"
                      maxLength={10}
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      onKeyDown={(e) => {
                        if (
                          !e.nativeEvent.isComposing &&
                          e.key === 'Enter' &&
                          joinCode.length >= 4 &&
                          isConnected &&
                          !actionBusy
                        ) {
                          void handleJoinRoom();
                        }
                      }}
                      placeholder="输入 6 位房间号"
                      aria-label="好友房间号"
                      className="isle-field"
                    />
                    <V2GameButton
                      className="isle-compact"
                      tone="wood"
                      disabled={!isConnected || actionBusy || joinCode.length < 4}
                      onClick={() => handleJoinRoom()}
                    >
                      {actionBusy && joinCode.length >= 4 ? '加入中…' : '加入房间'}
                    </V2GameButton>
                  </>
                )}
              </div>
              <small>
                {save.playerName} · 趣丸号 {save.quwanId}　每回合 20 秒出招，掉线 30 秒内可重连
              </small>
            </div>
          ))}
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
        {tab === 'rank' && (
          <>
            <div className="isle-row">
              <V2TabsBar
                label="选择排行榜赛道"
                tabs={[
                  { id: 'ranked_fair', label: 'S0 公平排位榜' },
                  { id: 'casual_free', label: 'S0 自由友谊榜' },
                ]}
                value={rankMode}
                onChange={setRankMode}
              />
              {selfRating && (
                <b>
                  我的积分 {selfRating.rating} · {selfRating.wins}胜 {selfRating.losses}负
                </b>
              )}
              <V2GameButton tone="wood" disabled={rankLoading} onClick={() => loadLeaderboard(rankMode)}>
                {rankLoading ? '刷新中…' : '刷新榜单'}
              </V2GameButton>
            </div>
            {rankNotice && <div role="status">{rankNotice}</div>}
            <div className="isle-list" aria-label="排行榜列表">
              {!rankEntries.length && (
                <V2EmptyState
                  icon="./assets/v2/overworld/mini_rank.png"
                  heading={rankLoading ? '正在打开荣誉榜…' : '暂时还没有上榜训练师'}
                />
              )}
              {rankEntries.map((row) => (
                <div
                  className="isle-tile isle-person"
                  key={row.userId}
                  data-chosen={row.userId === currentUserId}
                >
                  <b>
                    第 {row.rank} 名 · {row.nickname}
                    {row.userId === currentUserId && '（我）'}
                  </b>
                  <span className="ring-stat">
                    积分 {row.rating}　{row.wins} 胜 / {row.losses} 负　胜率 {row.winRate.toFixed(0)}%
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        {tab === 'history' && (
          <>
            <div className="isle-row">
              <V2TabsBar
                label="筛选对战记录"
                tabs={[
                  { id: 'all', label: '全部记录' },
                  { id: 'ranked_fair', label: '公平排位' },
                  { id: 'casual_free', label: '自由友谊' },
                ]}
                value={historyFilter}
                onChange={setHistoryFilter}
              />
              <V2GameButton tone="wood" disabled={historyLoading} onClick={() => loadHistory(historyFilter)}>
                {historyLoading ? '刷新中…' : '刷新战绩'}
              </V2GameButton>
            </div>
            {historyNotice && <div role="status">{historyNotice}</div>}
            <div className="isle-list" aria-label="近期战绩列表">
              {!historyItems.length && (
                <V2EmptyState heading={historyLoading ? '正在翻开战绩本…' : '还没有对战记录'} />
              )}
              {historyItems.map((m) => {
                const isParticipant =
                  currentUserId !== null && (m.p1UserId === currentUserId || m.p2UserId === currentUserId);
                const isDraw = m.winnerUserId === null;
                const selfWon = isParticipant && m.winnerUserId === currentUserId;
                const winnerName =
                  m.winnerUserId === null ? '平局' : m.winnerUserId === m.p1UserId ? m.p1Nickname : m.p2Nickname;
                const outcomeText = isDraw
                  ? '平局'
                  : isParticipant
                    ? selfWon
                      ? '胜利'
                      : '惜败'
                    : `${winnerName} 胜`;
                return (
                  <div key={m.id} className="isle-tile isle-person">
                    <b>{outcomeText}</b>
                    <div className="isle-stack">
                      {m.p1Nickname} 对战 {m.p2Nickname}
                      <small>
                        {MODE_DISPLAY[m.mode].title} · {m.turns} 回合 · {formatDurationZh(m.durationMs)}
                      </small>
                    </div>
                    <small>{formatShortTime(m.createdAt)}</small>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </V2ModalFrame>
  );
};
