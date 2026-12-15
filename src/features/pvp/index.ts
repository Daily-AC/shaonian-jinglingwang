/**
 * Sunny Ghibli x Modern Pokemon HD Remake — Frontend PVP UI & client controller barrel.
 */

export {
  PvpArenaModal,
  type PvpArenaModalProps,
  type PvpLobbyTab,
} from './PvpArenaModal.tsx';

export {
  PvpBattleView,
  type PvpBattleViewProps,
} from './PvpBattleView.tsx';

export {
  PvpBattleV2,
  type PvpBattleV2Props,
} from './PvpBattleV2.tsx';

export {
  planPvpTurnBeats,
  pvpPetToVisualSprite,
  applyVisualHpDelta,
  applyVisualSwitch,
  applyVisualFaint,
  type PvpChoreographyBeat,
  type PvpVisualSide,
} from './pvpTurnChoreography.ts';

export {
  PvpFairTeamBuilder,
  type PvpFairTeamBuilderProps,
} from './PvpFairTeamBuilder.tsx';

export {
  PvpClientController,
  isPvpServerMessage,
  createStandalonePvpTransport,
  createDefaultFairTeam,
  loadSavedFairTeam,
  saveFairTeam,
  countCasualEvOverflowPets,
  clampCasualPartyForPvp,
  fetchPvpLeaderboard,
  fetchPvpHistory,
  type PvpConnectionStatus,
  type PvpLogItem,
  type PvpTurnResolution,
  type PvpMatchEndSummary,
  type PvpCreatedRoomInfo,
  type PvpClientState,
  type PvpClientSender,
  type PvpClientTelemetryFn,
  type PvpLeaderboardItem,
  type PvpHistoryItem,
  type PvpLeaderboardResponse,
  type PvpHistoryResponse,
} from './pvpClient.ts';

export {
  PVP_MODE_COPY,
  PVP_STAT_META,
  getClientLegalSkillPool,
  formatNatureOption,
  formatShieldLabel,
  formatEndReason,
} from './pvpCopy.ts';
