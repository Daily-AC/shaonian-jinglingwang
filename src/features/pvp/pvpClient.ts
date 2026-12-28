import { getBoundPageAccount, getPageAccountEpoch, openPageSocket, pageAccountHeaders } from '../../engine/pageAccount.ts';
import { currentSlotSelection } from '../../engine/slotEffects.ts';
import { cloneSprite } from '../../engine/core.ts';
import { SPECIES, getSpecies } from '../../data/sprites.ts';
import { NATURES } from '../../data/world.ts';
import type { SpriteInstance } from '../../data/types.ts';
import type {
  PvpActionKind,
  PvpBattleSnapshot,
  PvpBotDifficulty,
  PvpClientWsMessage,
  PvpFairBuildEntry,
  PvpMatchEndReason,
  PvpMatchRecord,
  PvpMode,
  PvpRatingNote,
  PvpRatingRecord,
  PvpRosterValidationIssue,
  PvpServerWsMessage,
  PvpTurnEvent,
  TownMirrorSparRewardInfo,
  TownMirrorSparRule,
} from '../../../shared/protocol.ts';
import { PVP_MAX_EV_SINGLE, PVP_MAX_EV_TOTAL } from '../../../shared/protocol.ts';
import { getClientLegalSkillPool } from './pvpCopy.ts';

export type PvpConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface PvpLogItem {
  id: number;
  turn: number;
  kind: PvpTurnEvent['kind'] | 'turn_header' | 'system';
  side?: PvpTurnEvent['side'];
  skillId?: string;
  damage?: number;
  heal?: number;
  effectiveness?: number;
  effectivenessTag?: PvpTurnEvent['effectivenessTag'];
  isCrit?: boolean;
  hits?: number;
  status?: PvpTurnEvent['status'];
  petIndex?: number;
  text: string;
}

export interface PvpTurnResolution {
  seq: number;
  roomId: string;
  turn: number;
  wasSpeedTie: boolean;
  events: PvpTurnEvent[];
  beforeSnapshot: PvpBattleSnapshot;
  afterSnapshot: PvpBattleSnapshot;
}

export interface PvpMatchEndSummary {
  roomId: string;
  mode: PvpMode;
  season: string;
  winnerUserId: number | null;
  reason: PvpMatchEndReason;
  turns: number;
  durationMs: number;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  ratingNote?: PvpRatingNote;
  isBotMatch?: boolean;
  isTownMirror?: boolean;
  mirrorTargetQuwanId?: string;
  mirrorRule?: TownMirrorSparRule;
  townMirrorReward?: TownMirrorSparRewardInfo;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
  isFriendRoom?: boolean;
  dailyBotRatedUsed?: number;
  dailyBotRatedLimit?: number;
}

export interface PvpBotOfferState {
  mode: PvpMode;
  waitedMs: number;
  dailyRatedRemaining: number;
  dailyRatedLimit: number;
  ratingCap: number;
  isAboveRatingCap: boolean;
  ratedEligible: boolean;
  difficulty: PvpBotDifficulty;
  hintText: string;
}

export interface PvpCreatedRoomInfo {
  roomId: string;
  roomCode: string;
  mode: PvpMode;
  expiresAt: number;
}

export interface PvpClientState {
  connectionStatus: PvpConnectionStatus;
  view: 'lobby' | 'battle';
  pendingLobby: 'queue' | 'create' | 'join' | null;
  recoverableRoomId: string | null;
  queuedMode: PvpMode | null;
  queueSize: number;
  activeMatchCount: number;
  queuedAt: number | null;
  botOffer: PvpBotOfferState | null;
  createdRoom: PvpCreatedRoomInfo | null;
  snapshot: PvpBattleSnapshot | null;
  lastTurnResolution: PvpTurnResolution | null;
  battleLog: PvpLogItem[];
  lastMatchEnd: PvpMatchEndSummary | null;
  pendingAction: { turn: number; action: PvpActionKind; index: number } | null;
  opponentDisconnectedUntil: number | null;
  serverTimeOffsetMs: number;
  errorMessage: string | null;
  validationIssues: PvpRosterValidationIssue[];
}

export interface PvpClientSender {
  send(msg: PvpClientWsMessage): boolean;
}

export type PvpClientTelemetryFn = (
  event: 'pvp_queue' | 'pvp_match_end' | 'pvp_disconnect',
  meta?: Record<string, unknown>,
) => void;

export type PvpMatchEndResult = 'win' | 'loss' | 'draw' | 'cancelled';

function resolveSelfUserId(snapshot: PvpBattleSnapshot | null | undefined): number | null {
  if (!snapshot) return null;
  const selfPub =
    snapshot.yourSide === 'p1'
      ? snapshot.p1
      : snapshot.yourSide === 'p2'
        ? snapshot.p2
        : null;
  return selfPub && typeof selfPub.userId === 'number' && Number.isFinite(selfPub.userId)
    ? selfPub.userId
    : null;
}

/**
 * Derive the client-perspective match outcome (`win` / `loss` / `draw` / `cancelled`)
 * from a `pvp_match_end` payload and its authoritative battle snapshot.
 */
export function resolvePvpMatchEndResult(
  msg: Pick<
    Extract<PvpServerWsMessage, { type: 'pvp_match_end' }>,
    'reason' | 'winnerUserId' | 'snapshot'
  >,
  fallbackSnapshot?: PvpBattleSnapshot | null,
): PvpMatchEndResult {
  if (msg.reason === 'cancelled') return 'cancelled';
  if (
    msg.reason === 'draw' ||
    msg.winnerUserId === null ||
    msg.winnerUserId === undefined ||
    typeof msg.winnerUserId !== 'number' ||
    !Number.isFinite(msg.winnerUserId)
  ) {
    return 'draw';
  }
  const selfUserId = resolveSelfUserId(msg.snapshot) ?? resolveSelfUserId(fallbackSnapshot);
  if (selfUserId === null) return 'draw';
  return msg.winnerUserId === selfUserId ? 'win' : 'loss';
}

/**
 * Resolve a non-negative finite integer match duration (ms).
 * Prefers authoritative `serverDurationMs` when valid; falls back to locally tracked
 * room start time for the same room, and never produces NaN or a negative value.
 */
export function resolvePvpMatchDurationMs(
  serverDurationMs: unknown,
  matchStartedAtMs: number | null,
  nowMs: number,
): number {
  if (
    typeof serverDurationMs === 'number' &&
    Number.isFinite(serverDurationMs) &&
    serverDurationMs >= 0
  ) {
    return Math.round(serverDurationMs);
  }
  if (
    typeof matchStartedAtMs === 'number' &&
    Number.isFinite(matchStartedAtMs) &&
    Number.isFinite(nowMs)
  ) {
    return Math.max(0, Math.round(nowMs - matchStartedAtMs));
  }
  return 0;
}

export interface PvpLeaderboardItem extends PvpRatingRecord {
  rank: number;
  nickname: string;
  quwanId: string;
  winRate: number;
}

export interface PvpHistoryItem extends PvpMatchRecord {
  p1Nickname: string;
  p2Nickname: string;
  p1QuwanId: string;
  p2QuwanId: string;
}

export interface PvpLeaderboardResponse {
  mode: PvpMode;
  season: string;
  entries: PvpLeaderboardItem[];
  selfRating: PvpRatingRecord | null;
}

export interface PvpHistoryResponse {
  mode: PvpMode | 'all';
  matches: PvpHistoryItem[];
}

const FAIR_TEAM_STORAGE_KEY = 'snjlw_pvp_fair_team_v1';
const MAX_LOG_ITEMS = 120;

const PVP_SERVER_MSG_TYPES: ReadonlySet<string> = new Set([
  'pvp_queued',
  'pvp_queue_status',
  'pvp_bot_offer',
  'pvp_bot_offer_revoked',
  'pvp_queue_left',
  'pvp_room_created',
  'pvp_match_found',
  'pvp_snapshot',
  'pvp_action_ack',
  'pvp_turn_resolved',
  'pvp_opponent_status',
  'pvp_match_end',
  'pvp_error',
]);

/** Type guard for forwarding inbound server messages from a shared `/ws` connection. */
export function isPvpServerMessage(msg: unknown): msg is PvpServerWsMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    typeof (msg as Record<string, unknown>)['type'] === 'string' &&
    PVP_SERVER_MSG_TYPES.has((msg as Record<string, unknown>)['type'] as string)
  );
}

/** Build a balanced 3-pet default team for `ranked_fair` (Lv.100, EV 255/255/0). */
export function createDefaultFairTeam(): PvpFairBuildEntry[] {
  const picks = ['caojingshou', 'yanjingtu', 'shuijingxiong'];
  const team: PvpFairBuildEntry[] = [];
  for (const id of picks) {
    if (!SPECIES[id]) continue;
    const sp = getSpecies(id);
    const pool = getClientLegalSkillPool(id, 100);
    const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
    const nature = NATURES[sp.recommendedNature] ? sp.recommendedNature : isPhys ? '固执' : '谨慎';
    team.push({
      speciesId: id,
      gender: 'M',
      nature,
      evs: isPhys
        ? { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 }
        : { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds: pool.slice(-4),
      isShiny: false,
    });
  }
  return team;
}

function sanitizeFairEntry(raw: unknown): PvpFairBuildEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const speciesId = typeof r['speciesId'] === 'string' ? r['speciesId'] : '';
  if (!SPECIES[speciesId]) return null;
  const pool = new Set(getClientLegalSkillPool(speciesId, 100));
  const rawSkills = Array.isArray(r['skillIds']) ? r['skillIds'] : [];
  const skillIds = Array.from(
    new Set(rawSkills.filter((id): id is string => typeof id === 'string' && pool.has(id))),
  ).slice(0, 4);
  if (skillIds.length === 0) {
    skillIds.push(...Array.from(pool).slice(-4));
  }
  const nature =
    typeof r['nature'] === 'string' && NATURES[r['nature']] ? r['nature'] : '平常';
  const rawEvs = (typeof r['evs'] === 'object' && r['evs'] !== null
    ? r['evs']
    : {}) as Record<string, unknown>;
  const clampEv = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0, Math.min(PVP_MAX_EV_SINGLE, Math.floor(v)))
      : 0;
  const evs = {
    hp: clampEv(rawEvs['hp']),
    atk: clampEv(rawEvs['atk']),
    def: clampEv(rawEvs['def']),
    spatk: clampEv(rawEvs['spatk']),
    spdef: clampEv(rawEvs['spdef']),
    spd: clampEv(rawEvs['spd']),
  };
  let over = evs.hp + evs.atk + evs.def + evs.spatk + evs.spdef + evs.spd - PVP_MAX_EV_TOTAL;
  if (over > 0) {
    const keys: Array<keyof typeof evs> = ['spd', 'spdef', 'spatk', 'def', 'atk', 'hp'];
    for (const k of keys) {
      if (over <= 0) break;
      const take = Math.min(evs[k], over);
      evs[k] -= take;
      over -= take;
    }
  }
  return {
    speciesId,
    gender: r['gender'] === 'F' ? 'F' : 'M',
    nature,
    evs,
    skillIds,
    isShiny: Boolean(r['isShiny']),
    ...(typeof r['nickname'] === 'string' && r['nickname'].trim()
      ? { nickname: r['nickname'].trim().slice(0, 14) }
      : {}),
  };
}

export function loadSavedFairTeam(): PvpFairBuildEntry[] {
  if (typeof window === 'undefined') return createDefaultFairTeam();
  try {
    const raw = window.localStorage.getItem(FAIR_TEAM_STORAGE_KEY);
    if (!raw) return createDefaultFairTeam();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createDefaultFairTeam();
    const valid = parsed
      .map(sanitizeFairEntry)
      .filter((e): e is PvpFairBuildEntry => e !== null)
      .slice(0, 6);
    return valid.length > 0 ? valid : createDefaultFairTeam();
  } catch {
    return createDefaultFairTeam();
  }
}

export function saveFairTeam(team: readonly PvpFairBuildEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAIR_TEAM_STORAGE_KEY, JSON.stringify(team.slice(0, 6)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

/**
 * Check a player's `casual_free` backpack party locally so obvious effort-value caps
 * (single stat > 255 or total > 510) can be trimmed cleanly before sending or warned clearly.
 */
export function countCasualEvOverflowPets(party: readonly SpriteInstance[]): number {
  let count = 0;
  for (const p of party) {
    const { hp, atk, def, spatk, spdef, spd } = p.evs;
    if (
      hp > PVP_MAX_EV_SINGLE ||
      atk > PVP_MAX_EV_SINGLE ||
      def > PVP_MAX_EV_SINGLE ||
      spatk > PVP_MAX_EV_SINGLE ||
      spdef > PVP_MAX_EV_SINGLE ||
      spd > PVP_MAX_EV_SINGLE ||
      hp + atk + def + spatk + spdef + spd > PVP_MAX_EV_TOTAL
    ) {
      count += 1;
    }
  }
  return count;
}

/** Create a non-mutating copy of `party` with effort values clamped to [0, 255] and total <= 510. */
export function clampCasualPartyForPvp(party: readonly SpriteInstance[]): SpriteInstance[] {
  const clampStatEv = (v: number): number =>
    Number.isFinite(v) ? Math.min(PVP_MAX_EV_SINGLE, Math.max(0, Math.trunc(v))) : 0;
  return party.slice(0, 6).map((pet) => {
    const evs = {
      hp: clampStatEv(pet.evs.hp),
      atk: clampStatEv(pet.evs.atk),
      def: clampStatEv(pet.evs.def),
      spatk: clampStatEv(pet.evs.spatk),
      spdef: clampStatEv(pet.evs.spdef),
      spd: clampStatEv(pet.evs.spd),
    };
    let over = evs.hp + evs.atk + evs.def + evs.spatk + evs.spdef + evs.spd - PVP_MAX_EV_TOTAL;
    if (over > 0) {
      for (const k of ['spd', 'spdef', 'spatk', 'def', 'atk', 'hp'] as const) {
        if (over <= 0) break;
        const drop = Math.min(evs[k], over);
        evs[k] -= drop;
        over -= drop;
      }
    }
    const cloned = cloneSprite(pet);
    cloned.evs = evs;
    return cloned;
  });
}

function createInitialState(): PvpClientState {
  return {
    connectionStatus: 'disconnected',
    view: 'lobby',
    pendingLobby: null,
    recoverableRoomId: null,
    queuedMode: null,
    queueSize: 0,
    activeMatchCount: 0,
    queuedAt: null,
    botOffer: null,
    createdRoom: null,
    snapshot: null,
    lastTurnResolution: null,
    battleLog: [],
    lastMatchEnd: null,
    pendingAction: null,
    opponentDisconnectedUntil: null,
    serverTimeOffsetMs: 0,
    errorMessage: null,
    validationIssues: [],
  };
}

/**
 * Reactive client state bridge for authoritative PVP rooms.
 * Attach either to the shared `/ws` connection in Phase 2 (`attachSender` + `handleServerMessage`)
 * or to `createStandalonePvpTransport(controller)`.
 */
export class PvpClientController {
  private state: PvpClientState = createInitialState();
  private sender: PvpClientSender | null = null;
  private readonly listeners = new Set<(snap: PvpClientState) => void>();
  private readonly mirrorRewards = new Set<(roomId: string, reward: TownMirrorSparRewardInfo) => void>();
  private readonly onMirrorRoleChanged?: () => void;
  private pendingMirror: { targetQuwanId: string; rule: TownMirrorSparRule } | null = null;
  // Null means an explicit "find my room" request. Undefined means no request.
  private reconnectingRoom: string | null | undefined;
  private readonly finishedMirrors = new Set<string>();
  private readonly onTelemetry?: PvpClientTelemetryFn;
  private logSeq = 1;
  private turnResolutionSeq = 0;
  private activeMatchTiming: { roomId: string; startedAtMs: number } | null = null;

  constructor(options?: { sender?: PvpClientSender; onTelemetry?: PvpClientTelemetryFn; onMirrorRoleChanged?: () => void }) {
    this.sender = options?.sender ?? null;
    this.onTelemetry = options?.onTelemetry;
    this.onMirrorRoleChanged = options?.onMirrorRoleChanged;
  }

  // A returning role may receive a genuine credit without having reopened
  // the battle. Deliver it once without restoring another page's end screen.
  subscribeMirrorRewards(listener: (roomId: string, reward: TownMirrorSparRewardInfo) => void): () => void {
    this.mirrorRewards.add(listener);
    return () => { this.mirrorRewards.delete(listener); };
  }

  subscribe(listener: (state: PvpClientState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): PvpClientState {
    return this.state;
  }

  attachSender(sender: PvpClientSender | null): void {
    this.sender = sender;
  }

  setConnectionStatus(status: PvpConnectionStatus): void {
    const prev = this.state.connectionStatus;
    if (prev === status) return;
    if (status === 'disconnected') {
      this.pendingMirror = null;
      this.reconnectingRoom = undefined;
    }
    // The server drops queues and waiting rooms on disconnect, but keeps live matches.
    this.update(status === 'disconnected' ? {
      connectionStatus: status, pendingLobby: null, queuedMode: null, queuedAt: null, queueSize: 0, activeMatchCount: 0, botOffer: null, createdRoom: null,
    } : { connectionStatus: status });

    if (status === 'disconnected' && this.state.snapshot?.phase === 'active') {
      this.onTelemetry?.('pvp_disconnect', {
        roomId: this.state.snapshot.roomId,
        mode: this.state.snapshot.mode,
        phase: this.state.snapshot.phase,
        turn: this.state.snapshot.turn,
      });
    }

    // Automatically request snapshot resync if reconnecting mid-battle
    if (status === 'connected' && this.state.snapshot?.phase === 'active') {
      this.requestReconnect(this.state.snapshot.roomId);
    }
  }

  clearError(): void {
    if (this.state.errorMessage || this.state.validationIssues.length > 0) {
      this.update({ errorMessage: null, validationIssues: [] });
    }
  }

  returnToLobby(): void {
    this.activeMatchTiming = null;
    this.pendingMirror = null;
    this.reconnectingRoom = undefined;
    this.update({
      view: 'lobby',
      pendingLobby: null,
      recoverableRoomId: null,
      queuedMode: null,
      queueSize: 0,
      activeMatchCount: 0,
      queuedAt: null,
      botOffer: null,
      createdRoom: null,
      snapshot: null,
      lastTurnResolution: null,
      battleLog: [],
      lastMatchEnd: null,
      pendingAction: null,
      opponentDisconnectedUntil: null,
      errorMessage: null,
      validationIssues: [],
    });
  }

  private sendLobby(kind: NonNullable<PvpClientState['pendingLobby']>, payload: PvpClientWsMessage): boolean {
    if (this.state.pendingLobby || this.state.queuedMode || this.state.createdRoom ||
        this.state.recoverableRoomId || this.state.view !== 'lobby') return false;
    this.pendingMirror = payload.type === 'pvp_mirror_spar'
      ? { targetQuwanId: payload.targetQuwanId, rule: payload.rule }
      : null;
    this.update({ pendingLobby: kind });
    if (this.send(payload)) return true;
    this.pendingMirror = null;
    this.update({ pendingLobby: null });
    return false;
  }

  joinQueue(params: {
    mode: PvpMode;
    party?: SpriteInstance[];
    fairBuilds?: PvpFairBuildEntry[];
    nickname?: string;
    slotIndex?: 0 | 1 | 2;
  }): boolean {
    this.clearError();
    const payload: Extract<PvpClientWsMessage, { type: 'pvp_queue_join' }> & {
      slotIndex?: 0 | 1 | 2;
    } = {
      type: 'pvp_queue_join',
      mode: params.mode,
      ...(params.party ? { party: params.party } : {}),
      ...(params.fairBuilds ? { fairBuilds: params.fairBuilds } : {}),
      ...(params.nickname ? { nickname: params.nickname } : {}),
      ...(params.slotIndex !== undefined ? { slotIndex: params.slotIndex } : {}),
    };
    const ok = this.sendLobby('queue', payload);
    if (ok) {
      this.onTelemetry?.('pvp_queue', { action: 'join', mode: params.mode });
    }
    return ok;
  }

  leaveQueue(): boolean {
    this.pendingMirror = null;
    const ok = this.send({ type: 'pvp_queue_leave' });
    this.update({ pendingLobby: null, queuedMode: null, queueSize: 0, activeMatchCount: 0, queuedAt: null, botOffer: null });
    return ok;
  }

  acceptBotOffer(): boolean {
    if (!this.state.queuedMode || !this.state.botOffer) return false;
    this.clearError();
    return this.send({ type: 'pvp_accept_bot_offer' });
  }

  declineBotOffer(): boolean {
    if (!this.state.queuedMode || !this.state.botOffer) return false;
    this.update({ botOffer: null });
    return this.send({ type: 'pvp_decline_bot_offer' });
  }

  startTownMirrorSpar(params: {
    targetQuwanId: string;
    rule: TownMirrorSparRule;
    party?: SpriteInstance[];
    fairBuilds?: PvpFairBuildEntry[];
    nickname?: string;
    slotIndex?: 0 | 1 | 2;
    selectedVersion?: number;
  }): boolean {
    this.clearError();
    const selected = currentSlotSelection();
    if (selected && selected.slotIndex !== params.slotIndex) return false;
    const selectedVersion = params.selectedVersion ?? selected?.version;
    const payload: Extract<PvpClientWsMessage, { type: 'pvp_mirror_spar' }> = {
      type: 'pvp_mirror_spar',
      targetQuwanId: params.targetQuwanId,
      rule: params.rule,
      ...(selectedVersion !== undefined ? { selectedVersion } : {}),
      ...(params.party ? { party: params.party } : {}),
      ...(params.fairBuilds ? { fairBuilds: params.fairBuilds } : {}),
      ...(params.nickname ? { nickname: params.nickname } : {}),
      ...(params.slotIndex !== undefined ? { slotIndex: params.slotIndex } : {}),
    };
    return this.sendLobby('queue', payload);
  }

  createRoom(params: {
    mode: PvpMode;
    party?: SpriteInstance[];
    fairBuilds?: PvpFairBuildEntry[];
    nickname?: string;
    slotIndex?: 0 | 1 | 2;
  }): boolean {
    this.clearError();
    const payload: Extract<PvpClientWsMessage, { type: 'pvp_room_create' }> & {
      slotIndex?: 0 | 1 | 2;
    } = {
      type: 'pvp_room_create',
      mode: params.mode,
      ...(params.party ? { party: params.party } : {}),
      ...(params.fairBuilds ? { fairBuilds: params.fairBuilds } : {}),
      ...(params.nickname ? { nickname: params.nickname } : {}),
      ...(params.slotIndex !== undefined ? { slotIndex: params.slotIndex } : {}),
    };
    return this.sendLobby('create', payload);
  }

  joinRoom(params: {
    roomCode: string;
    party?: SpriteInstance[];
    fairBuilds?: PvpFairBuildEntry[];
    nickname?: string;
    slotIndex?: 0 | 1 | 2;
  }): boolean {
    this.clearError();
    const cleaned = params.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length < 4) {
      this.update({ errorMessage: '请输入完整的 6 位好友房间号' });
      return false;
    }
    const payload: Extract<PvpClientWsMessage, { type: 'pvp_room_join' }> & {
      slotIndex?: 0 | 1 | 2;
    } = {
      type: 'pvp_room_join',
      roomCode: cleaned,
      ...(params.party ? { party: params.party } : {}),
      ...(params.fairBuilds ? { fairBuilds: params.fairBuilds } : {}),
      ...(params.nickname ? { nickname: params.nickname } : {}),
      ...(params.slotIndex !== undefined ? { slotIndex: params.slotIndex } : {}),
    };
    return this.sendLobby('join', payload);
  }

  leaveRoom(roomId?: string): boolean {
    const target = roomId ?? this.state.createdRoom?.roomId ?? this.state.snapshot?.roomId;
    if (!target) return false;
    const ok = this.send({ type: 'pvp_room_leave', roomId: target });
    if (this.state.createdRoom?.roomId === target) {
      this.update({ createdRoom: null });
    }
    return ok;
  }

  submitAction(action: PvpActionKind, index: number): boolean {
    const snap = this.state.snapshot;
    if (!snap || snap.phase !== 'active') return false;
    this.clearError();
    const ok = this.send({
      type: 'pvp_action',
      roomId: snap.roomId,
      turn: snap.turn,
      action,
      index,
    });
    if (ok) {
      this.update({ pendingAction: { turn: snap.turn, action, index } });
    }
    return ok;
  }

  requestReconnect(roomId?: string): boolean {
    this.reconnectingRoom = roomId ?? null;
    const role = currentSlotSelection();
    const ok = this.send({
      type: 'pvp_reconnect',
      ...(role ? { slotIndex: role.slotIndex, selectedVersion: role.version } : {}),
      ...(roomId ? { roomId } : {}),
    });
    if (!ok) this.reconnectingRoom = undefined;
    return ok;
  }

  /** Estimated server timestamp in ms based on last received snapshot clock offset. */
  getEstimatedServerNow(): number {
    return Date.now() + this.state.serverTimeOffsetMs;
  }

  handleServerMessage(msg: PvpServerWsMessage): void {
    const roomId = this.state.snapshot?.roomId;
    if ('roomId' in msg && msg.roomId && this.finishedMirrors.has(msg.roomId)) return;
    if ('snapshot' in msg && msg.snapshot?.isTownMirror) {
      const user = getBoundPageAccount();
      if (user !== null && msg.snapshot.p1?.userId !== user) return;
      if ('roomId' in msg && msg.roomId !== msg.snapshot.roomId) return;
      if (msg.type === 'pvp_snapshot' && this.finishedMirrors.has(msg.snapshot.roomId)) return;
    }
    switch (msg.type) {
      case 'pvp_queued':
        this.update({
          pendingLobby: null,
          recoverableRoomId: null,
          queuedMode: msg.mode,
          queueSize: msg.queueSize,
          activeMatchCount: msg.activeMatchCount ?? 0,
          queuedAt: msg.queuedAt,
          botOffer: null,
          createdRoom: null,
          errorMessage: null,
          validationIssues: [],
        });
        return;

      case 'pvp_queue_status':
        if (this.state.queuedMode === msg.mode) {
          this.update({
            queueSize: msg.queueSize,
            activeMatchCount: msg.activeMatchCount,
          });
        }
        return;

      case 'pvp_bot_offer':
        if (this.state.queuedMode === msg.mode) {
          this.update({
            botOffer: {
              mode: msg.mode,
              waitedMs: msg.waitedMs,
              dailyRatedRemaining: msg.dailyRatedRemaining,
              dailyRatedLimit: msg.dailyRatedLimit,
              ratingCap: msg.ratingCap,
              isAboveRatingCap: msg.isAboveRatingCap,
              ratedEligible: msg.ratedEligible,
              difficulty: msg.difficulty,
              hintText: msg.hintText,
            },
          });
        }
        return;

      case 'pvp_bot_offer_revoked':
        if (this.state.botOffer !== null) {
          this.update({ botOffer: null });
        }
        return;

      case 'pvp_queue_left':
        this.update({
          pendingLobby: null,
          recoverableRoomId: null,
          queuedMode: null,
          queueSize: 0,
          activeMatchCount: 0,
          queuedAt: null,
          botOffer: null,
          createdRoom: null,
        });
        return;

      case 'pvp_room_created':
        this.update({
          pendingLobby: null,
          recoverableRoomId: null,
          queuedMode: null,
          queueSize: 0,
          activeMatchCount: 0,
          queuedAt: null,
          botOffer: null,
          createdRoom: {
            roomId: msg.roomId,
            roomCode: msg.roomCode,
            mode: msg.mode,
            expiresAt: msg.expiresAt,
          },
          errorMessage: null,
          validationIssues: [],
        });
        return;

      case 'pvp_match_found': {
        const snap = msg.snapshot;
        if (snap.isTownMirror && (!this.pendingMirror ||
            this.pendingMirror.targetQuwanId !== snap.mirrorTargetQuwanId ||
            this.pendingMirror.rule !== snap.mirrorRule)) return;
        this.pendingMirror = null;
        this.reconnectingRoom = undefined;
        const opp = snap.yourSide === 'p1' ? snap.p2 : snap.p1;
        const nowMs = Date.now();
        this.activeMatchTiming = { roomId: snap.roomId, startedAtMs: nowMs };
        this.update({
          view: 'battle',
          pendingLobby: null,
          recoverableRoomId: null,
          queuedMode: null,
          queueSize: 0,
          activeMatchCount: 0,
          queuedAt: null,
          botOffer: null,
          createdRoom: null,
          snapshot: snap,
          lastTurnResolution: null,
          lastMatchEnd: null,
          pendingAction: null,
          opponentDisconnectedUntil: snap.opponentDisconnectedUntil ?? null,
          serverTimeOffsetMs: snap.serverTime - nowMs,
          errorMessage: null,
          validationIssues: [],
          battleLog: [
            {
              id: this.logSeq++,
              turn: snap.turn,
              kind: 'turn_header',
              text: `匹配成功！对手是【${opp.nickname}】，第 1 回合开始！`,
            },
          ],
        });
        return;
      }

      case 'pvp_snapshot': {
        const snap = msg.snapshot;
        if (snap.isTownMirror && roomId !== snap.roomId &&
            this.reconnectingRoom !== null && this.reconnectingRoom !== snap.roomId) return;
        this.reconnectingRoom = undefined;
        this.pendingMirror = null;
        const selfPub = snap.yourSide === 'p1' ? snap.p1 : snap.p2;
        const nowMs = Date.now();
        if (snap.phase === 'active') {
          if (this.activeMatchTiming?.roomId !== snap.roomId) {
            this.activeMatchTiming = { roomId: snap.roomId, startedAtMs: nowMs };
          }
        } else if (this.activeMatchTiming?.roomId === snap.roomId) {
          this.activeMatchTiming = null;
        }
        this.update({
          view: 'battle',
          pendingLobby: null,
          recoverableRoomId: null,
          queuedMode: null,
          queuedAt: null,
          queueSize: 0,
          activeMatchCount: 0,
          botOffer: null,
          errorMessage: null,
          validationIssues: [],
          createdRoom: null,
          snapshot: snap,
          lastMatchEnd: null,
          lastTurnResolution: null,
          opponentDisconnectedUntil: snap.opponentDisconnectedUntil ?? null,
          serverTimeOffsetMs: snap.serverTime - nowMs,
          pendingAction: selfPub.submittedAction ? this.state.pendingAction : null,
          battleLog: this.appendLogs([
            {
              id: this.logSeq++,
              turn: snap.turn,
              kind: 'system',
              text: `已重新同步至第 ${snap.turn} 回合战况！`,
            },
          ]),
        });
        return;
      }

      case 'pvp_action_ack':
        if (roomId !== msg.roomId || this.state.snapshot?.turn !== msg.turn || this.state.lastMatchEnd) return;
        this.update({
          pendingAction: { turn: msg.turn, action: msg.action, index: msg.index },
        });
        return;

      case 'pvp_turn_resolved': {
        const snap = msg.snapshot;
        if ((roomId || snap.isTownMirror) && (msg.roomId !== roomId || this.state.lastMatchEnd)) return;
        const nowMs = Date.now();
        if (snap.phase === 'active' && this.activeMatchTiming?.roomId !== snap.roomId) {
          this.activeMatchTiming = { roomId: snap.roomId, startedAtMs: nowMs };
        }
        const prevSnap = this.state.snapshot;
        const nextResolution: PvpTurnResolution | null =
          prevSnap && prevSnap.roomId === msg.roomId
            ? {
                seq: ++this.turnResolutionSeq,
                roomId: msg.roomId,
                turn: msg.turn,
                wasSpeedTie: msg.wasSpeedTie,
                events: msg.events,
                beforeSnapshot: prevSnap,
                afterSnapshot: snap,
              }
            : null;
        const newItems: PvpLogItem[] = [
          {
            id: this.logSeq++,
            turn: msg.turn,
            kind: 'turn_header',
            text: `第 ${msg.turn} 回合结算${msg.wasSpeedTie ? '（同速交替先手）' : ''}`,
          },
          ...msg.events.map((ev) => ({
            id: this.logSeq++,
            turn: msg.turn,
            kind: ev.kind,
            text: ev.text,
            side: ev.side,
            ...(ev.skillId !== undefined ? { skillId: ev.skillId } : {}),
            ...(ev.damage !== undefined ? { damage: ev.damage } : {}),
            ...(ev.heal !== undefined ? { heal: ev.heal } : {}),
            ...(ev.effectiveness !== undefined ? { effectiveness: ev.effectiveness } : {}),
            ...(ev.effectivenessTag !== undefined ? { effectivenessTag: ev.effectivenessTag } : {}),
            ...(ev.isCrit !== undefined ? { isCrit: ev.isCrit } : {}),
            ...(ev.hits !== undefined ? { hits: ev.hits } : {}),
            ...(ev.status !== undefined ? { status: ev.status } : {}),
            ...(ev.petIndex !== undefined ? { petIndex: ev.petIndex } : {}),
          })),
        ];
        this.update({
          snapshot: snap,
          lastTurnResolution: nextResolution,
          pendingAction: null,
          opponentDisconnectedUntil: snap.opponentDisconnectedUntil ?? null,
          serverTimeOffsetMs: snap.serverTime - nowMs,
          battleLog: this.appendLogs(newItems),
        });
        return;
      }

      case 'pvp_opponent_status':
        if (msg.roomId !== roomId || this.state.lastMatchEnd) return;
        this.update({
          opponentDisconnectedUntil: msg.connected ? null : (msg.reconnectDeadlineAt ?? null),
          battleLog: this.appendLogs([
            {
              id: this.logSeq++,
              turn: this.state.snapshot?.turn ?? 0,
              kind: 'system',
              text: msg.connected
                ? '对手已成功重连，对战继续！'
                : '对手暂时断线，正在等待 30 秒内重连…',
            },
          ]),
        });
        return;

      case 'pvp_match_end': {
        if (roomId && msg.roomId !== roomId) return;
        if (msg.isTownMirror) {
          this.finishedMirrors.add(msg.roomId);
          if (this.finishedMirrors.size > 32) {
            const oldest = this.finishedMirrors.values().next().value;
            if (oldest !== undefined) this.finishedMirrors.delete(oldest);
          }
          const reward = msg.townMirrorReward;
          const role = currentSlotSelection();
          if (reward && reward.pearlsGranted > 0 && reward.updatedSlot &&
              (!role || (role.slotIndex === reward.updatedSlot.slotIndex && role.version < reward.updatedSlot.version))) {
            for (const listener of this.mirrorRewards) listener(msg.roomId, reward);
          }
          if (!roomId || this.state.snapshot?.roomId !== roomId) return;
        }
        const nowMs = Date.now();
        const priorSameRoomSnap =
          this.state.snapshot?.roomId === msg.roomId ? this.state.snapshot : null;
        const matchedStartMs =
          this.activeMatchTiming && this.activeMatchTiming.roomId === msg.roomId
            ? this.activeMatchTiming.startedAtMs
            : null;
        const durationMs = resolvePvpMatchDurationMs(msg.durationMs, matchedStartMs, nowMs);
        const result = resolvePvpMatchEndResult(msg, priorSameRoomSnap);
        const turns =
          typeof msg.turns === 'number' && Number.isFinite(msg.turns)
            ? Math.max(0, Math.round(msg.turns))
            : 0;
        this.activeMatchTiming = null;

        const summary: PvpMatchEndSummary = {
          roomId: msg.roomId,
          mode: msg.mode,
          season: msg.season,
          winnerUserId: msg.winnerUserId,
          reason: msg.reason,
          turns: msg.turns,
          durationMs,
          ratingBefore: msg.ratingBefore,
          ratingAfter: msg.ratingAfter,
          ratingDelta: msg.ratingDelta,
          ...(msg.ratingNote ? { ratingNote: msg.ratingNote } : {}),
          ...(msg.isBotMatch ? { isBotMatch: true } : {}),
          ...(msg.isTownMirror ? { isTownMirror: true } : {}),
          ...(msg.mirrorTargetQuwanId ? { mirrorTargetQuwanId: msg.mirrorTargetQuwanId } : {}),
          ...(msg.mirrorRule ? { mirrorRule: msg.mirrorRule } : {}),
          ...(msg.townMirrorReward ? { townMirrorReward: msg.townMirrorReward } : {}),
          ...(msg.botSourceNickname ? { botSourceNickname: msg.botSourceNickname } : {}),
          ...(msg.botDifficulty ? { botDifficulty: msg.botDifficulty } : {}),
          ...(msg.isFriendRoom ? { isFriendRoom: true } : {}),
          ...(msg.dailyBotRatedUsed !== undefined ? { dailyBotRatedUsed: msg.dailyBotRatedUsed } : {}),
          ...(msg.dailyBotRatedLimit !== undefined ? { dailyBotRatedLimit: msg.dailyBotRatedLimit } : {}),
        };
        this.update({
          snapshot: msg.snapshot,
          lastMatchEnd: summary,
          pendingAction: null,
          opponentDisconnectedUntil: null,
          serverTimeOffsetMs:
            typeof msg.snapshot?.serverTime === 'number' && Number.isFinite(msg.snapshot.serverTime)
              ? msg.snapshot.serverTime - nowMs
              : this.state.serverTimeOffsetMs,
        });
        this.onTelemetry?.('pvp_match_end', {
          roomId: msg.roomId,
          mode: msg.mode,
          reason: msg.reason,
          result,
          turns,
          durationMs,
          ...(typeof msg.ratingDelta === 'number' && Number.isFinite(msg.ratingDelta)
            ? { ratingDelta: msg.ratingDelta }
            : {}),
        });
        return;
      }

      case 'pvp_error':
        if (msg.roomId && roomId && msg.roomId !== roomId) return;
        if (msg.code === 'MIRROR_ROLE_CHANGED') {
          if (!this.pendingMirror) return;
          if (this.onMirrorRoleChanged) {
            this.returnToLobby();
            this.onMirrorRoleChanged();
            return;
          }
        }
        this.pendingMirror = null;
        this.reconnectingRoom = undefined;
        this.update({
          pendingLobby: null,
          recoverableRoomId: msg.code === 'ALREADY_IN_BATTLE' ? msg.roomId ?? null : null,
          createdRoom: msg.code === 'ROOM_EXPIRED' ? null : this.state.createdRoom,
          errorMessage: msg.message,
          validationIssues: msg.issues ?? [],
          // Clear optimistic pending action if server rejected the command
          pendingAction:
            msg.code === 'ACTION_ALREADY_SUBMITTED' ? this.state.pendingAction : null,
        });
        return;
    }
  }

  private appendLogs(items: PvpLogItem[]): PvpLogItem[] {
    const merged = [...this.state.battleLog, ...items];
    return merged.length > MAX_LOG_ITEMS ? merged.slice(merged.length - MAX_LOG_ITEMS) : merged;
  }

  private send(msg: PvpClientWsMessage): boolean {
    if (!this.sender) {
      this.update({ errorMessage: '联机通道尚未连接，请先登录账号并稍候重试' });
      return false;
    }
    const ok = this.sender.send(msg);
    if (!ok) {
      this.update({ errorMessage: '当前连接不稳定，正在尝试重新连接…' });
    }
    return ok;
  }

  private update(patch: Partial<PvpClientState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

/**
 * Optional standalone `/ws` transport binding when not reusing a shared app socket.
 * Automatically reconnects with exponential backoff during an active match.
 */
export function createStandalonePvpTransport(
  controller: PvpClientController,
  wsUrl?: string,
): { connect: () => void; disconnect: () => void } {
  let socket: WebSocket | null = null;
  let closedByUser = false;
  let retryTimer: number | null = null;
  let retryAttempt = 0;
  const backoff = [1000, 2000, 4000, 8000];
  const accountEpoch = getPageAccountEpoch();
  const role = currentSlotSelection();
  const sameOwner = () => getPageAccountEpoch() === accountEpoch && currentSlotSelection() === role;

  const resolveUrl = (): string => {
    if (wsUrl) return wsUrl;
    if (typeof window === 'undefined') return 'ws://127.0.0.1:8795/ws';
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${window.location.host}/ws`;
  };

  const clearRetry = () => {
    if (retryTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const connect = () => {
    if (typeof window === 'undefined' || !sameOwner()) return;
    closedByUser = false;
    clearRetry();
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    controller.setConnectionStatus('connecting');
    try {
      socket = wsUrl ? new WebSocket(wsUrl) : openPageSocket(resolveUrl());
    } catch {
      controller.setConnectionStatus('disconnected');
      return;
    }

    const connectedSocket = socket;
    const current = () => !closedByUser && socket === connectedSocket && sameOwner();
    controller.attachSender({
      send(msg) {
        if (!current() || connectedSocket.readyState !== WebSocket.OPEN) return false;
        try {
          connectedSocket.send(JSON.stringify(msg));
          return true;
        } catch {
          return false;
        }
      },
    });

    socket.onopen = () => {
      if (!current()) return;
      retryAttempt = 0;
      controller.setConnectionStatus('connected');
    };
    socket.onmessage = (ev) => {
      if (!current()) return;
      if (typeof ev.data !== 'string') return;
      try {
        const parsed: unknown = JSON.parse(ev.data);
        if (isPvpServerMessage(parsed)) {
          controller.handleServerMessage(parsed);
        }
      } catch {
        // ignore non-JSON frames
      }
    };
    socket.onclose = (event) => {
      if (!current()) return;
      socket = null;
      controller.setConnectionStatus('disconnected');
      if (event?.code === 4001) {
        // The account has moved to another page. Never compete with it.
        controller.returnToLobby();
        return;
      }
      if (!closedByUser) {
        const delay = backoff[Math.min(retryAttempt, backoff.length - 1)] ?? 8000;
        retryAttempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      }
    };
    socket.onerror = () => {
      // onclose handles reconnect cleanly
    };
  };

  const disconnect = () => {
    closedByUser = true;
    clearRetry();
    controller.attachSender(null);
    if (socket) {
      try {
        socket.close(1000, 'USER_CLOSED');
      } catch {
        // ignore
      }
      socket = null;
    }
    controller.setConnectionStatus('disconnected');
  };

  return { connect, disconnect };
}

export async function fetchPvpLeaderboard(
  mode: PvpMode,
  season = 'S0',
  limit = 50,
): Promise<PvpLeaderboardResponse> {
  const params = new URLSearchParams({ mode, season, limit: String(limit) });
  const res = await fetch(`/api/pvp/leaderboard?${params.toString()}`, {
    credentials: 'include',
    headers: pageAccountHeaders(),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('暂时无法读取排行榜');
  }
  return (await res.json()) as PvpLeaderboardResponse;
}

export async function fetchPvpHistory(options?: {
  mode?: PvpMode;
  mine?: boolean;
  limit?: number;
}): Promise<PvpHistoryResponse> {
  const params = new URLSearchParams();
  if (options?.mode) params.set('mode', options.mode);
  if (options?.mine) params.set('mine', '1');
  params.set('limit', String(options?.limit ?? 25));
  const res = await fetch(`/api/pvp/history?${params.toString()}`, {
    credentials: 'include',
    headers: pageAccountHeaders(),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('暂时无法读取对战记录');
  }
  return (await res.json()) as PvpHistoryResponse;
}

// Serialize edits for this page account. A delayed PUT must never undo a newer
// allocation or race the initial GET when the arena is immediately reopened.
let fairWrite: { epoch: number; done: Promise<boolean> } | undefined;

/**
 * Fetches the authenticated player's cloud-synced `ranked_fair` preset.
 * Returns `null` gracefully when unauthenticated (401), offline, or unset.
 */
export async function fetchCloudFairTeam(): Promise<PvpFairBuildEntry[] | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const epoch = getPageAccountEpoch();
    if (fairWrite?.epoch === epoch) await fairWrite.done;
    if (epoch !== getPageAccountEpoch()) return null;
    const res = await fetch('/api/pvp/fair-team', {
      method: 'GET',
      credentials: 'include',
      headers: pageAccountHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as {
      ok?: boolean;
      builds?: unknown;
      updatedAt?: string | null;
    } | null;
    if (!data || !Array.isArray(data.builds)) {
      return null;
    }
    const valid = data.builds
      .map(sanitizeFairEntry)
      .filter((entry): entry is PvpFairBuildEntry => entry !== null)
      .slice(0, 6);
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

/**
 * Persists the player's `ranked_fair` preset to the cloud so it follows them across devices.
 * Resolves to `false` gracefully on 401/offline without throwing.
 */
export async function saveCloudFairTeam(
  builds: readonly PvpFairBuildEntry[],
): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  const sanitized = builds
    .map(sanitizeFairEntry)
    .filter((entry): entry is PvpFairBuildEntry => entry !== null)
    .slice(0, 6);
  if (sanitized.length === 0) return false;
  const epoch = getPageAccountEpoch();
  const previous = fairWrite?.epoch === epoch ? fairWrite.done : undefined;
  const done = (async () => {
    if (previous) await previous;
    if (epoch !== getPageAccountEpoch()) return false;
    const res = await fetch('/api/pvp/fair-team', {
      method: 'PUT',
      credentials: 'include',
      cache: 'no-store',
      headers: { ...pageAccountHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ builds: sanitized }),
    });
    return res.ok;
  })().catch(() => false);
  fairWrite = { epoch, done };
  try {
    return await done;
  } finally {
    if (fairWrite?.done === done) fairWrite = undefined;
  }
}
