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
