import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Badge, Scene, SceneAction } from '../../components/scenes/Scene.tsx';
import { ArenaTeam } from './ArenaTeam.tsx';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
import './ArenaGate.css';
import type { SaveSlot } from '../../data/types.ts';
import { sendDuelInviteApi } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { getPageAccountEpoch, pageAccountHeaders } from '../../engine/pageAccount.ts';
import { currentSlotSelection } from '../../engine/slotEffects.ts';
import type {
  PvpFairBuildEntry,
  PvpMode,
  TownMirrorSparRewardInfo,
  TownMirrorSparRule,
} from '../../../shared/protocol.ts';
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
import { PVP_MODE_COPY, formatDurationZh, formatShortTime } from './pvpCopy.ts';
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
  /** Optional offline town mirror target to immediately start a zero-rating mirror spar. */
  autoMirrorSparTarget?: { quwanId: string; nickname: string; rule: TownMirrorSparRule } | null;
  /** Use the unified V2 PixiJS+GSAP battle stage for live PVP (matches PVE setting; defaults on). */
  v2BattleEnabled?: boolean;
  /** Respect the player's screen shake setting during PVP hits. */
  screenShakeEnabled?: boolean;
  /** Invoked when WebGL/Pixi fails in PVP and falls back to classic PvpBattleView. */
  onFallbackClassic?: () => void;
  /** Flush pending local save to cloud before starting casual_free PVP so server reads latest EVs/party. */
  onFlushSaveBeforePvp?: () => Promise<void | boolean>;
  onMirrorRoleChanged?: () => void;
  /** Synchronize server-credited town-mirror spar rewards (works for both shared and standalone controllers). */
  onTownMirrorReward?: (roomId: string, reward: TownMirrorSparRewardInfo) => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

type VisibleLobbyTab = 'match' | 'builder' | 'rank' | 'history';

const SEASON_LABEL = 'S0';
const MODE_DISPLAY = {
  ranked_fair: { title: '公平排位赛' },
  casual_free: { title: '自由友谊赛' },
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

export const PvpArenaModal: React.FC<PvpArenaModalProps> = ({
  save,
  currentUserId = null,
  controller: externalController,
  autoConnectStandalone = true,
  initialMode = 'ranked_fair',
  initialTab = 'match',
  autoJoinRoomCode: invitationCode,
  autoCreateFriendTarget: invitationTarget = null,
  autoMirrorSparTarget: mirrorSparProp = null,
  v2BattleEnabled = true,
  screenShakeEnabled = true,
  onFallbackClassic,
  onFlushSaveBeforePvp,
  onMirrorRoleChanged,
  onTownMirrorReward,
  onToast,
  onClose,
}) => {
  const accountEpoch = getPageAccountEpoch();
  const selection = currentSlotSelection();
  const internalController = useMemo(() => new PvpClientController({ onMirrorRoleChanged }),
    [currentUserId, accountEpoch, selection, save.slotIndex, onMirrorRoleChanged]);
  const controller = externalController ?? internalController;

  // An invitation belongs to the trainer who opened this screen. Changing
  // both account and connection must not replay it on the new socket.
  const [opening] = useState(() => ({ userId: currentUserId, accountEpoch, slotIndex: save.slotIndex, selection }));
  const sameAccount = currentUserId === opening.userId;
  const sameMirrorRole = sameAccount && opening.accountEpoch === accountEpoch &&
    save.slotIndex === opening.slotIndex && opening.selection === selection;
  const autoJoinRoomCode = sameAccount ? invitationCode : undefined;
  const autoCreateFriendTarget = sameAccount ? invitationTarget : null;
  const autoMirrorSparTarget = sameMirrorRole ? mirrorSparProp : null;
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
  const [friendOpen, setFriendOpen] = useState(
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
  const onTownMirrorRewardRef = useRef(onTownMirrorReward);
  onTownMirrorRewardRef.current = onTownMirrorReward;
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
  const autoMirrorSparFiredRef = useRef<string | null>(null);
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

  useLayoutEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => controller.subscribeMirrorRewards((roomId, reward) => {
    if (sameMirrorRole) onTownMirrorRewardRef.current?.(roomId, reward);
  }), [controller, sameMirrorRole]);

  // Wait only for this visit's initial read. Starting a game never grants
  // permission to overwrite a preset with a default or cached lineup.
  // Establish ownership before any control can accept input.
  useLayoutEffect(() => {
    const account = pageAccountHeaders()['X-Page-Account'];
    const epoch = getPageAccountEpoch();
    let closed = false;
    const current = () => !closed && pageAccountHeaders()['X-Page-Account'] === account &&
      epoch === getPageAccountEpoch();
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
    setFriendOpen(true);
  }, [autoCreateFriendTarget]);

  useEffect(() => {
    if (!cleanedAutoJoinCode) return;
    setJoinCode(cleanedAutoJoinCode);
    setTab('match');
    setFriendOpen(true);
  }, [cleanedAutoJoinCode]);

  useEffect(() => {
    if (initialTab !== 'friend' && !cleanedAutoJoinCode && !autoCreateFriendTarget) return;
    setFriendOpen(true);
    const id = window.setTimeout(() => {
      if (!autoCreateFriendTarget) {
        joinInputRef.current?.focus();
      }
    }, 120);
    return () => window.clearTimeout(id);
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
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [state.queuedAt]);

  const loadLeaderboard = useCallback(async (targetMode: PvpMode) => {
    setRankLoading(true);
    setRankNotice(null);
    try {
      const boardRes = await fetchPvpLeaderboard(targetMode, SEASON_LABEL, 30);
      setRankEntries(boardRes.entries);
      setSelfRating(boardRes.selfRating);
    } catch {
      setRankNotice('现在还没连上排行榜，登录联网后再点刷新就能看到啦！');
    } finally {
      setRankLoading(false);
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

  useV2EscapeHatch('pvp-battle', isInBattle, () => {
    if (state.snapshot?.phase === 'active') onToast?.('对战正在进行中，想退出请点右下角「认输」哦！');
    else controller.returnToLobby();
  }, 76);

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
    async (kind: PvpMode | 'join' | 'mirror', send: () => void) => {
      const live = controller.getState();
      if (actionBusyRef.current || live.pendingLobby || live.createdRoom || live.queuedMode ||
          live.recoverableRoomId || live.view !== 'lobby') return;
      const read = fairReadRef.current!;
      actionBusyRef.current = true;
      setActionBusy(true);
      try {
        if (kind !== 'casual_free' && kind !== 'mirror') {
          const loaded = await read.ready;
          if (!read.current()) return;
          if (!loaded && !fairTeamDirtyRef.current) {
            onToastRef.current?.('本次公平对战将使用本机阵容。');
          }
          if (fairTeamSyncTimerRef.current !== undefined) saveEditedTeam();
        }
        if (kind !== 'ranked_fair') {
          const saved = await onFlushSaveBeforePvpRef.current?.();
          if (kind === 'mirror' && saved === false) {
            if (read.current()) onToastRef.current?.('阵容还没同步好，请稍后重试。');
            return;
          }
        }
        if (read.current() && controller.getState().connectionStatus === 'connected') send();
      } catch {
        if (read.current()) onToastRef.current?.('阵容还没同步好，请稍后重试。');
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

  const handleStartMirrorSpar = useCallback(
    (target: { quwanId: string; nickname: string; rule: TownMirrorSparRule }) => {
      if (!sameMirrorRole) return;
      if (saveRef.current.party.length === 0) {
        onToastRef.current?.('随身背包还没有出战精灵，先去带上伙伴吧！');
        return;
      }
      if (controller.getState().connectionStatus !== 'connected') {
        onToastRef.current?.('现在是离线状态，登录联网后就能与留影切磋啦！');
        return;
      }
      const targetMode: PvpMode = target.rule === 'fair_100' ? 'ranked_fair' : 'casual_free';
      return prepareLineup('mirror', () => {
        if (opening.selection !== currentSlotSelection() || opening.slotIndex !== saveRef.current.slotIndex) return;
        audio.playSfx('turnBanner');
        const latestSave = saveRef.current;
        controller.startTownMirrorSpar({
          targetQuwanId: target.quwanId,
          rule: target.rule,
          party: clampCasualPartyForPvp(latestSave.party),
          nickname: latestSave.playerName,
          slotIndex: latestSave.slotIndex,
          selectedVersion: opening.selection?.version,
        });
        setMode(targetMode);
      });
    },
    [controller, opening, prepareLineup, sameMirrorRole],
  );

  // Auto-launch town offline mirror spar once when opened from an offline trainer's card
  useEffect(() => {
    if (!autoMirrorSparTarget) return;
    if (
      state.connectionStatus !== 'connected' ||
      state.view !== 'lobby' ||
      state.createdRoom ||
      state.queuedMode
    ) {
      return;
    }
    const sig = `${autoMirrorSparTarget.quwanId}:${autoMirrorSparTarget.rule}`;
    if (autoMirrorSparFiredRef.current === sig) return;
    autoMirrorSparFiredRef.current = sig;
    void handleStartMirrorSpar(autoMirrorSparTarget);
  }, [
    autoMirrorSparTarget,
    handleStartMirrorSpar,
    state.connectionStatus,
    state.createdRoom,
    state.queuedMode,
    state.view,
  ]);

  const handleJoinRoom = useCallback(
    (overrideCode?: string) => {
      const targetCode = (overrideCode ?? joinCode)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      if (targetCode.length !== 6) return;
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
    if (cleanedAutoJoinCode.length !== 6) return;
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
    if (state.pendingLobby && state.pendingLobby !== 'queue') {
      onToast?.('正在确认好友房，请稍候。');
      return;
    }
    if (state.queuedMode || state.pendingLobby === 'queue') {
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
    const snapIsMirror = Boolean(state.snapshot.isTownMirror);
    const handleReturnFromBattle = () => {
      controller.returnToLobby();
      if (snapIsMirror && autoMirrorSparTarget) {
        onClose();
      }
    };
    const handlePlayAgain = () => {
      if (snapIsMirror && state.snapshot?.mirrorTargetQuwanId && state.snapshot?.mirrorRule) {
        const replayTarget = {
          quwanId: state.snapshot.mirrorTargetQuwanId,
          nickname: state.snapshot.botSourceNickname ?? '留影',
          rule: state.snapshot.mirrorRule,
        };
        controller.returnToLobby();
        void handleStartMirrorSpar(replayTarget);
        return;
      }
      const lastMode = state.snapshot?.mode ?? mode;
      controller.returnToLobby();
      setFriendOpen(false);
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
          onReturnToLobby={handleReturnFromBattle}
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
        onReturnToLobby={handleReturnFromBattle}
        onPlayAgain={handlePlayAgain}
        onClearError={() => controller.clearError()}
      />
    );
  }

  const isConnected = state.connectionStatus === 'connected';
  const isConnecting = state.connectionStatus === 'connecting';
  const room = state.createdRoom;
  const recover = state.recoverableRoomId;
  const queued = state.queuedMode;
  const busy = actionBusy || !!state.pendingLobby;
  const locked = !!(busy || queued || room || recover);
  const track = queued ?? room?.mode ?? mode;
  const fair = track === 'ranked_fair';
  const team = fair ? fairTeam : save.party;
  const leaveRoom = () => {
    if (!room) return;
    controller.leaveRoom(room.roomId);
    setInvitedFriend(null);
    setInviteDelivered(null);
    setFriendOpen(false);
  };
  const showLobby = () => {
    if (fairTeamSyncTimerRef.current !== undefined) saveEditedTeam();
    setTab('match');
  };

  if (tab === 'match' || queued || room || recover) {
    const action = recover ? '回到对局' : queued ? '取消匹配' : room ? '离开房间'
      : busy ? '同步中…' : isConnecting ? '连线中…' : !isConnected ? '返回游戏'
        : !team.length ? (fair ? '去配队' : '切到排位') : '开始对战';
    const activate = () => {
      if (recover) controller.requestReconnect(recover);
      else if (queued) controller.leaveQueue();
      else if (room) leaveRoom();
      else if (!isConnected) handleRequestClose();
      else if (!team.length) {
        if (fair) setTab('builder');
        else setMode('ranked_fair');
      } else void handleStartQueue(mode);
    };
    const status = queued
      ? `寻找对手中 · ${formatTimerClock(queueElapsedSec)} · 排队 ${state.queueSize} 人 · 对战中 ${state.activeMatchCount} 桌`
      : recover ? '上场对战还在进行中' : room ? '等待好友 · ' + room.roomCode
        : busy ? '正在同步阵容…' : isConnecting ? '正在连接竞技场…'
          : !isConnected ? '暂时离线，登录联网后再来对战吧'
            : !team.length ? (fair ? '先选好公平对战的伙伴' : '随身队为空，请先从仓库带上伙伴')
              : !fair && casualOverflowCount ? '努力值将在入场时折算' : '';
    const teamHint = !locked && !isConnecting && (!isConnected || !team.length);
    const notice = state.errorMessage && <button className="gate-error" type="button" onClick={() => controller.clearError()}>
      {state.errorMessage}{state.validationIssues.length > 1 && `（还有 ${state.validationIssues.length - 1} 处可以调整）`} · 知道了
    </button>;
    const drawer = friendOpen && !queued && !recover;
    const joinReady = isConnected && !busy && joinCode.length === 6;
    const friend = <>
      {notice}
      {!isConnected && <p>正在等待联网，连接后即可约战。</p>}
      {room ? <>
        <p>{MODE_DISPLAY[room.mode].title} · 等待{invitedFriend?.nickname ?? '好友'}加入</p>
        <small className="gate-drawer-rule" data-pvp-drawer-rule={room.mode}>
          {PVP_MODE_COPY[room.mode].ruleLine}
        </small>
        <strong className="gate-code" aria-label="好友房间号">{room.roomCode}</strong>
        <button type="button" className="sc-confirm" onClick={() => void handleCopyCode(room.roomCode)}>
          {copiedCode ? '已复制' : '复制房号'}
        </button>
        {invitedFriend && <>
          <p role="status">{inviteDelivered === null ? '正在发送约战邀请…' : inviteDelivered
            ? '已发出邀请，等待好友加入…' : '邀请未送达，可以复制房号给好友。'}</p>
          <button type="button" className="sc-secondary" disabled={inviteDelivered === null}
            onClick={() => setInviteAttempt(attempt => attempt + 1)}>再次提醒</button>
        </>}
        <button type="button" className="sc-secondary" onClick={leaveRoom}>{invitedFriend ? '取消约战' : '离开房间'}</button>
      </> : <>
        <p>按当前的{MODE_DISPLAY[mode].title}规则约战</p>
        <small className="gate-drawer-rule" data-pvp-drawer-rule={mode}>
          {PVP_MODE_COPY[mode].ruleLine}
        </small>
        <button type="button" className="sc-confirm" disabled={!isConnected || busy || !team.length}
          onClick={() => void handleCreateRoom(mode)}>{busy && !joinCode ? '正在准备…' : '创建房间'}</button>
        <label className="gate-join">已有房间号
          <input ref={joinInputRef} type="text" maxLength={6} value={joinCode}
            onChange={e => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter' && joinReady) void handleJoinRoom(); }}
            placeholder="输入 6 位房间号" aria-label="好友房间号" />
        </label>
        <button type="button" className="sc-secondary" disabled={!joinReady} onClick={() => void handleJoinRoom()}>
          {busy && joinCode ? '加入中…' : '加入房间'}
        </button>
        <button type="button" className="gate-resume" disabled={!isConnected || busy}
          onClick={() => controller.requestReconnect()}>找回对局</button>
      </>}
    </>;
    return <Scene id="pvp" title="趣丸竞技场" background="arenaGate" onClose={handleRequestClose}
      panel={drawer ? { title: '好友房', content: friend, close: () => setFriendOpen(false) } : undefined}>
      <ArenaTeam team={team} />
      <div className="sc-tools">
        <Badge icon="./assets/ui/icon_home.png" disabled={!!queued || !!recover || busy} onClick={() => setFriendOpen(true)}>好友房</Badge>
        <Badge icon="./assets/v2/overworld/mini_friends.png" disabled={locked} onClick={() => setTab('builder')}>配队</Badge>
        <Badge icon="./assets/v2/overworld/mini_rank.png" disabled={locked} onClick={() => setTab('rank')}>荣誉榜</Badge>
      </div>
      <div className="gate-news" role="status" data-by-team={teamHint}>
        {!drawer && !recover && notice}
        {status && <span>{status}</span>}
        {queued && state.botOffer && (
          <div className="gate-bot-offer" aria-label="镜像AI补位询问">
            <p className="gate-bot-offer-text">{state.botOffer.hintText}</p>
            <div className="gate-bot-offer-actions">
              <button
                type="button"
                className="gate-bot-offer-accept"
                onClick={() => {
                  audio.playSfx('turnBanner');
                  controller.acceptBotOffer();
                }}
              >
                挑战镜像 AI
              </button>
              <button
                type="button"
                className="gate-bot-offer-wait"
                onClick={() => {
                  audio.playSfx('click');
                  controller.declineBotOffer();
                }}
              >
                继续等真人
              </button>
            </div>
          </div>
        )}
      </div>
      <button type="button" className="gate-mode" data-fair={fair} disabled={locked}
        title="切换对战模式" onClick={() => {
          audio.playSfx('cardSnap');
          controller.clearError();
          setMode(fair ? 'casual_free' : 'ranked_fair');
        }}>
        <i aria-hidden />{fair ? '公平排位 · 统一 100 级' : '自由友谊 · 随身队'} <ChevronDown size={22} strokeWidth={3} />
      </button>
      <p className="gate-mode-rule" data-fair={fair} data-pvp-mode-rule={track}>
        {PVP_MODE_COPY[track].ruleLine}
      </p>
      <SceneAction plate="match" disabled={busy || isConnecting || (!!recover && !isConnected)}
        onClick={e => { if (e.detail < 2) activate(); }}>{action}</SceneAction>
    </Scene>;
  }
  return (
    <V2ModalFrame modalId="pvp" heading={tab === 'builder' ? '公平配队' : '荣誉榜'} width={1070} height={618} onClose={showLobby}>
      <div className="isle-stack ring-lobby">
        {tab !== 'builder' && <V2TabsBar label="荣誉榜分页" tabs={[
          { id: 'rank', label: '排行榜' }, { id: 'history', label: '战绩' },
        ]} value={tab} onChange={setTab} />}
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
                onToast?.('登录联网后点「开始对战」就能开战！');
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
                        {MODE_DISPLAY[m.mode].title}
                        {m.isTownMirror ? ' · 【城镇留影】' : m.isBot ? ' · 【镜像AI】' : ''}
                        {m.isFriendRoom && ' · 好友约战'}
                        {' · '}
                        {m.turns} 回合 · {formatDurationZh(m.durationMs)}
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
