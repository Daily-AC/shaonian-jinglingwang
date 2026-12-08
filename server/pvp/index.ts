/**
 * Lane A — Server-Authoritative PVP barrel for minimal Phase 2 wiring
 * in `server/db.ts`, `server/wsHub.ts`, and `server/app.ts`.
 */

export {
  getLegalSkillPool,
  isLegalDisplaySpecies,
  validateRoster,
  validateFairBuilds,
  validateSubmissionPayload,
  buildDefaultFairTeam,
  type ValidateRosterOptions,
} from './roster.ts';

export {
  PVP_DEFAULT_SEASON,
  PVP_DEFAULT_RATING,
  PVP_MIN_RATING,
  PVP_DEFAULT_ELO_K,
  computeEloDelta,
  initPvpSchema,
  PvpStore,
  type PvpLeaderboardEntry,
  type PvpMatchHistoryEntry,
  type RecordMatchInput,
  type RecordMatchResult,
} from './store.ts';

export {
  isPvpClientMessageType,
  peekIsPvpRawMessage,
  parsePvpClientMessage,
  sanitizeRoomCode,
} from './protocol.ts';

export {
  DEFAULT_MAX_PVP_TURNS,
  createSeededRng,
  createSideState,
  buildBattleSnapshot,
  validatePlayerAction,
  pickDefaultAction,
  resolveBattleStep,
  isActionRequired,
  isTurnReadyToResolve,
  countAlivePets,
  findFirstAliveBenchIndex,
  type PvpSide,
  type SubmittedAction,
  type PvpSideState,
  type PvpBattleState,
  type TurnResolutionResult,
} from './battleResolver.ts';

export {
  PVP_WAITING_ROOM_TTL_MS,
  PvpRoomManager,
  createSystemScheduler,
  createVirtualScheduler,
  type PvpUserIdentity,
  type PvpTransport,
  type PvpTimerHandle,
  type PvpScheduler,
  type VirtualScheduler,
  type PvpTelemetryEvent,
  type PvpRoomManagerOptions,
} from './roomManager.ts';

export {
  handlePvpHttpRequest,
  type PvpHttpRouteOptions,
} from './httpRoutes.ts';
