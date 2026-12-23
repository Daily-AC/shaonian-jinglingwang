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
  PVP_BOT_RATING_CAP,
  PVP_BOT_DAILY_RATED_LIMIT,
  isBotUserId,
  getBeijingDayRangeIso,
  computeEloDelta,
  computeHalfBotElo,
  initPvpSchema,
  PvpStore,
  type PvpLeaderboardEntry,
  type PvpMatchHistoryEntry,
  type PvpMirrorFairSample,
  type PvpMirrorCasualSample,
  type RecordMatchInput,
  type RecordMatchResult,
} from './store.ts';

export {
  selectBotDifficultyForRating,
  buildAiPublicView,
  choosePvpAiAction,
  type PvpAiPublicView,
} from './aiPolicy.ts';

export {
  FALLBACK_BOT_NICKNAME,
  formatTownMirrorNickname,
  convertPartyToFairBuilds,
  buildTownMirrorSparParty,
  generateMirrorBotRoster,
  type MirrorBotRosterResult,
} from './mirrorRoster.ts';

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
  PVP_BOT_OFFER_DELAY_MS,
  PVP_DEFAULT_BOT_THINK_RANGE_MS,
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
