/**
 * Unified Telemetry Taxonomy v2 (`snjlw.telemetry.taxonomy.v2`).
 * Single source of truth shared between the 4.75 KB client SDK (`src/engine/telemetrySdk.ts`),
 * legacy compatibility shim (`src/engine/telemetry.ts`), and `POST /api/t` server spooler.
 */

import type { TelemetryEventName } from './protocol.ts';

export const TELEMETRY_FLAGS = {
  PRIORITY_IMMEDIATE: 1 << 0,
  SAMPLED_FORCE: 1 << 1,
  HAS_BREADCRUMBS: 1 << 2,
  /** Server-only flag: stripped on untrusted client ingress (`flags &= 0x07`). */
  SERVER_AUTHORITATIVE: 1 << 3,
} as const;

export const TELEMETRY_SCENES = {
  unknown: 0,
  splash: 1,
  auth: 2,
  slot_select: 3,
  world_map: 4,
  battle_pve: 5,
  battle_pvp: 6,
  manor: 7,
  fusion_lab: 8,
  rogue_tower: 9,
  rift_boss: 10,
  pokedex: 11,
  shop: 12,
} as const;

export type TelemetrySceneName = keyof typeof TELEMETRY_SCENES;

/** All 67 v2 taxonomy event codes (superset of the 51 core codes + 16 pacing/economy codes). */
export const TELEMETRY_CODES = {
  // Funnel & pacing (101..120)
  ftue_15s_beat: 101,
  ftue_2m_breakthrough: 102,
  ftue_10m_surprise: 103,
  pacing_stall_detected: 104,
  catch_attempt_outcome: 105,
  level_catchup_sync: 106,
  boot_stage: 110,
  session_start: 111,
  session_end: 112,
  splash_view: 113,
  auth_attempt: 114,
  register_ok: 115,
  login_ok: 116,
  slot_enter: 117,
  starter_pick: 118,
  ftue_step: 119,
  map_enter: 120,

  // Species & battle (200..207)
  species_appear: 200,
  battle_start: 201,
  battle_win: 202,
  battle_catch: 203,
  battle_defeat: 204,
  species_obtain: 205,
  species_evolve: 206,
  species_party_usage: 207,

  // Gameplay & progression (300..331)
  fusion_result: 300,
  rogue_run_start: 301,
  rogue_relic_pick: 302,
  rogue_run_end: 303,
  chain_catch_peak: 304,
  rift_boss_contrib: 305,
  qol_feature_use: 306,
  summon_use: 310,
  hotspring_start: 311,
  hotspring_done: 312,
  hunt_roll: 313,
  modal_open: 320,
  modal_close: 321,
  pvp_queue: 330,
  pvp_match_end: 331,

  // Economy & quotas (401..406)
  econ_faucet: 401,
  econ_sink: 402,
  econ_arbitrage_guard: 403,
  veteran_migration_claim: 404,
  legacy_vault_redeem: 405,
  quota_hit: 406,

  // Client performance & saveSync (500..506)
  web_vitals: 500,
  frame_profile: 501,
  perf_sample: 502,
  resource_perf_agg: 503,
  asset_cdn_pick: 504,
  asset_fallback: 505,
  save_sync_perf: 506,

  // Errors & reliability (600..605)
  client_error: 600,
  white_screen_detected: 601,
  render_freeze: 602,
  save_sync_anomaly: 603,
  asset_load_error_burst: 604,
  ws_disconnect: 605,

  // Server probes (700..704)
  http_route_1m: 700,
  sqlite_lock_stat: 701,
  sqlite_slow_query: 702,
  runtime_health_1m: 703,
  server_unhandled_error: 704,

  // Feedback & experiments (800..802)
  feedback_open: 800,
  feedback_submit: 801,
  release_ab_assign: 802,
} as const;

export type TelemetryTaxonomyEventName = keyof typeof TELEMETRY_CODES;
export type TelemetryEventCode = (typeof TELEMETRY_CODES)[TelemetryTaxonomyEventName];

/** Bidirectional map for all 25 legacy v1 TelemetryEventName entries. */
export const LEGACY_EVENT_CODES: Readonly<Record<TelemetryEventName, number>> = {
  splash_view: 113,
  register_ok: 115,
  login_ok: 116,
  starter_pick: 118,
  ftue_step: 119,
  map_enter: 120,
  battle_start: 201,
  battle_win: 202,
  battle_catch: 203,
  battle_defeat: 204,
  summon_use: 310,
  hotspring_start: 311,
  hotspring_done: 312,
  hunt_roll: 313,
  modal_open: 320,
  modal_close: 321,
  pvp_queue: 330,
  pvp_match_end: 331,
  pvp_disconnect: 605,
  quota_hit: 406,
  asset_cdn_pick: 504,
  asset_fallback: 505,
  perf_sample: 502,
  client_error: 600,
  feedback_open: 800,
};

export const CODE_TO_LEGACY_EVENT: Readonly<Record<number, TelemetryEventName>> = Object.fromEntries(
  Object.entries(LEGACY_EVENT_CODES).map(([name, code]) => [code, name as TelemetryEventName]),
) as Readonly<Record<number, TelemetryEventName>>;

export const KNOWN_TELEMETRY_CODE_SET: ReadonlySet<number> = new Set(Object.values(TELEMETRY_CODES));
