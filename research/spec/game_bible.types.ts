/**
 * 《少年精灵王》（Sinomon Master / 92jlw.com, 2012–2014）
 * Canonical Architecture & Restoration TypeScript Schema (V3 Blueprint)
 *
 * Generated: 2026-12-07 from 8 Bible volumes (research/bible/01..08) and
 * 14 normalized JSON specifications (research/spec/*.json).
 *
 * NOTE: Research/spec contract file — kept outside src/ during the
 * research-first phase so the live V2 build stays untouched until V3 begins.
 */

export type EvidenceStatus =
  | 'confirmed_pixel'       // Directly verified on original 2013–2014 Flash screenshot / HD MP4 frame
  | 'confirmed_primary'     // Directly stated in original 7k7k / 4399 / official Tieba announcement
  | 'confirmed_community'   // Cross-verified across multiple veteran player logs / guides
  | 'single_source_memory'  // Recalled by 1 source without official text/screenshot (e.g. hot-spring monkey)
  | 'partial'               // Feature confirmed, some numeric constants missing from surviving archives
  | 'unverified';           // SWF server/client constant not archived anywhere on the public web

export type GameEra =
  | 'core_2013'    // Launch core (2013-02 ~ 2013-06): onboarding, battle, bag, 12 gyms, routes, battle center
  | 'zone8_2013'   // Open beta boom (2013-07 ~ 2014-02): manor, summon circle, hot spring, VIP park, 8 zones
  | 'late_2014';   // Late expansion (2014-03 ~ 2014-09): traits, 6-slot gear, family tech, trade house, Ch.9, 6th cycle

export type ModuleCadence =
  | 'always'       // Unrestricted core / permanent feature
  | 'session'      // Triggers during play sessions / online timer
  | 'daily'        // Daily reset quota (e.g., summon circle 1/day, hot spring 1/day, arena 5/day)
  | 'weekly'       // Weekly reset / weekend schedule (e.g., Quwan Times, mood week, King Battle, family salary)
  | 'timed'        // Fixed clock window or seasonal rotation (e.g., Honor Battle, Battlefield, holidays)
  | 'milestone';   // One-time progression / achievement / story chapter

export type ImplementationStatus =
  | 'implemented'  // Core loop faithfully present in V2
  | 'partial'      // Present in V2 but simplified, split, or missing key authentic rules/art
  | 'stub'         // Minimal placeholder or reference-only entry
  | 'missing';     // Not yet present in V2

export type V3BuildPhase =
  | 'P0_ui_and_core_fixes'        // Phase 1: 4 material families, real item PNGs, Bag/In-battle/Victory/SkillReplace/Defeat overhaul, formula fixes
  | 'P1_childhood_daily_loop'     // Phase 2: 庄园召唤阵, 15号公路温泉升级(含红白蛋/鸭子/小猴), 5合1三阶猎命引擎, 小屋种植/装修, 趣丸时报, 美草鹿/仙女龙活动, +93只原版RGBA精灵
  | 'P2_full_world_24gyms_story'  // Phase 3: 补全12城镇+11~21公路专属玩法+24道馆(含3A评级与12/12超进化)+9章90节主线+全庄园小游戏(六边蜂巢排排看/骰子破案/卡牌/烹饪/出海)
  | 'P3_late_2014_endgame';       // Phase 4: 家族(官职/4科技/牧场/果园)+满级特性系统+6槽精灵装备锻造合成+三代繁殖与精灵蛋+黄金岛交易行+巅峰/荣誉/矿山+第六周目刻印

/**
 * The 4 authentic 2013–2014 Flash visual material families extracted from
 * 4399 1920×1120 HD MP4 frames and 7k7k/Tieba zero-watermark screenshots.
 * Eliminates V2's monotonous 29/29 dark-brown flat box problem.
 */
export type MaterialFamily =
  | 'crimson_mahogany_chamfer' // #310D03→#743100, asymmetric TL+BR ~30° chamfer, 1.5–2px crisp #E2E2E2 border, top ~18% glass sheen
  | 'parchment_cream_slot'     // #E6B654 warm parchment (logs/dialogue) & #F6D484 bright cream 3×4 item grid slots
  | 'blue_steel_hex'           // #0C4F84→#006AB7 hexagonal tech plate (传说精灵大挑战, 庄园小游戏大厅, 商城电光舞台)
  | 'themed_illustrated_frame';// Full scene-painted backdrops (温泉木牌, 繁殖阳光牧场, 努力转林间光斑, 星座星空, 玩家名片奶油格纹)

/**
 * 160+ historical modules collapse cleanly into 14 reusable runtime engines.
 * Building these 14 engines faithfully makes full 2014 restoration tractable.
 */
export type ReusableEngineId =
  | 'engine_world_overworld'      // Isometric/2.5D click-to-walk stage, 4-dir walk cycles, portals, NPCs, wild spawns, route props
  | 'engine_turn_battle'          // 16(+1) type turn combat, shutter wipe, VS bar, 2/3/4 hex dock, stat pills, hurt sprites, settlement
  | 'engine_inventory_and_shop'   // 3×4 bright cream item slots, unified icon atlas, dot-grid shop cards, batch feed, confirm guards
  | 'engine_pet_roster_and_dex'   // 6-pet bag, zoom-from-ball transition, 6-axis radar chart, 4 bottom tabs, 484 dex, 4-panel comics
  | 'engine_hunt_3tier_16slot'    // Unified 5-in-1 小屋猎命引擎: 2×8=16 temp box + 3-tier progression cards + 一键拾取 (护符/采摘/修炼/大餐/特性)
  | 'engine_daily_summon_and_egg' // 庄园召唤阵 (1/day free 契约/放弃 + 200珍珠扩建), 精灵蛋孵化, 三代繁殖, 幻梦空间, 趣丸时报小明星
  | 'engine_idle_soak_and_farm'   // Timed idle/farm engine: 15号公路温泉 (10min=60k EXP + 红白蛋), 小屋种植 3×3 菜地, 14号摇钱树, 训练室寄养
  | 'engine_wheel_and_gacha'      // Wheels/cards/scratchers: 努力转 (6k珍珠→3/6/9 EV), 梦幻之塔转盘, 经验翻翻乐 4×3, 七星龙珠, 刮刮乐, 邮票抽奖
  | 'engine_boss_challenge_gate'  // 24 gyms (4-star 3A turn rating), 传说挑战 (S级直得+20次保底+削弱), 绝版气象馆 9瓣花盘, 万花筒4模式, 星级战
  | 'engine_arcade_minigame'      // Manor 12 minigames: 六边蜂巢排排看, 骰子棋破案, 8700战力卡牌, 冲冲看/画画看/顶顶看/吃吃看/守守看/跳跳看/打打看/拍拍看
  | 'engine_craft_and_equip'      // 6-slot 精灵装备 (3合1合成/强化/锻造), 6-slot 护符环吞噬升级, 人物时装制衣间, 小屋DIY家具装修
  | 'engine_progression_tree'     // 10-tier 小屋目标称号, 成就, 星座10星连线, 每日活跃度, 精灵组合/性格组合战力, 10维总战力结算
  | 'engine_story_and_dialogue'   // Comic cutout NPC dialogue, 9章90节 quest state machine, choices (Ch.8 Nikola), 趣丸时报翻页, 微电影
  | 'engine_social_and_family';   // Offline-simulated + optional multiplayer 家族 (6官职/4科技/果园/牧场/BOSS), 好友/偷菜/祝福, 拜师, 邮箱, 名片, 黄金岛交易行

export interface CanonicalModuleSpec {
  id: string;
  name: string;
  zone: string;
  category: string;
  era: GameEra;
  cadence: ModuleCadence;
  materialFamily: MaterialFamily;
  reusableEngine: ReusableEngineId;
  entryPath: string[];
  unlockCondition: string;
  limits: string;
  currenciesIn: string[];
  rewardsOut: string[];
  coreRules: string[];
  numericParams?: Record<string, unknown>;
  npcs?: string[];
  relatedPets?: string[];
  v2Status: ImplementationStatus;
  v2Notes?: string;
  v3Phase: V3BuildPhase;
  sources: string[];
  confidence: EvidenceStatus;
}

/**
 * Unified 5-in-1 小屋三阶「猎命式」养成引擎配置
 * Verified on 护符 (628934), 采摘 (630326), 修炼 (631633), 大餐 (633500), 特性 (4399:369468).
 */
export interface Hunt3TierEngineConfig {
  moduleId: 'XW_CHARM' | 'XW_PICK' | 'XW_TRAIN' | 'XW_FEAST' | 'LATE_TRAIT';
  title: string;
  actionButtonLabel: string; // '探险' | '采摘' | '修炼' | '享受大餐' | '偶遇'
  tempBoxCols: 8;
  tempBoxRows: 2;            // Always 2×8 = 16 slots
  tiers: [
    { index: 1; name: string; costPearls: number | null; highlightNote: string },
    { index: 2; name: string; costPearls: number | null; highlightNote: string },
    { index: 3; name: string; costPearls: number | null; highlightNote: string },
  ];
  outputType: 'charm' | 'iv_fruit' | 'ev_pool' | 'exp_and_donut' | 'trait_chip';
  supportsOneClickPickup: true;
  supportsVip2InstantComplete: true;
  honorMemberAddsDailyTries: true;
  pityOrBonusRule?: string;
}

export type BattleHexConfig =
  | '4_hex_wild_pvp'       // 战斗 / 道具(绿药瓶) / 精灵 / 逃跑
  | '3_hex_legend_boss'    // 战斗 / 精灵 / 逃跑 (道具 hidden)
  | '2_hex_trainer_duel'   // 战斗 / 精灵 (道馆/活动单挑/荣誉之战)
  | '1_hex_ftue_warmup';   // 仅亮 战斗 (小武教学首战)

export type BattleStateId =
  | 'TRANSITION_SHUTTER_WIPE'   // Comic diagonal manga panel entry
  | 'INTRO_VS_BANNER'           // Trainer VS 100% progress bar
  | 'INTRO_DIALOGUE_AND_THROW'  // Trainer quote + ball summon
  | 'TURN_WAIT_INPUT'           // '轮到你啦！' + 20s center countdown + hex dock
  | 'TURN_DOCK_SKILLS'          // 4 right-slanted skill cards w/ dual 强/弱 corner shields + hover tooltip
  | 'TURN_DOCK_ITEMS'           // Tabbed bottom dock: [恢复药水 | 精灵球 | 解除异常], no overflow!
  | 'TURN_DOCK_ITEM_TARGET'     // 6-slot ally picker (active + bench!) with live HP/PP/status preview & waste guards
  | 'TURN_DOCK_SWITCH'          // 6-slot ally switch with counter 强/弱 badge
  | 'TURN_EXECUTE_QUEUE'        // Strict sequential animation queue: atk lunge, crit flash, DD tilt/vignette, dmg popup, status pills, hurt swap
  | 'CAPTURE_SEQUENCE'          // Historical prototype effect, not evidence of the original throw or timing
  | 'FORCED_SWITCH'             // Active pet fainted while bench alive
  | 'SETTLE_EXP_CARD'           // Compact 476×344 asymmetric chamfered card, blue EXP bar, NO dead '—' rows, +12%/VIP badges, green ▲ only on lvl-up
  | 'SETTLE_NEW_SKILL_MODAL'    // 2×2 minmax(0,1fr) grid + neon-blue banner; zero clipping!
  | 'SETTLE_EVOLUTION_RITUAL'   // Golden wireframe/grid morph + cheer pose + 战斗力 flame banner
  | 'SETTLE_CAPTURE_CARD'       // Hero spotlight for newly captured pet (actual thrown ball icon, gender, nature, crowns, NEW badge)
  | 'SETTLE_BOSS_MAIL_AND_EV'   // 9-ball load → 新消息 drop card + bottom-left [icon>>bag] toast + optional 努力值分配(255/510)
  | 'SETTLE_GYM_3A_RATING'      // 4-star gym badge + 3A/2A/A turn-count rank (≤13 turns inferred for 3A)
  | 'SETTLE_DEFEAT_TACTICS';    // Authentic '战术分析' modal: [推荐系] (克)→ [敌系] + counter guide (no paywall buy CTA)

export interface OperationStep {
  step: number;
  screen: string;
  action: string;
  targetControl: string;
  guard?: string;
  outcome: string;
  feedback: string;
}

export interface OperationPathSpec {
  id: string;
  name: string;
  category: 'entry' | 'ftue' | 'battle' | 'items' | 'home_manor' | 'world_hub' | 'daily_loop' | 'endgame';
  frequency: ModuleCadence;
  v2ClickCount: number | 'impossible' | 'missing';
  v3TargetClickCount: number;
  v2PainSummary: string;
  steps: OperationStep[];
  relatedModuleIds: string[];
  sources: string[];
}

export interface RetentionLoopSpec {
  id: 'loop_micro' | 'loop_session' | 'loop_daily' | 'loop_weekly' | 'loop_master';
  name: string;
  timescale: string;
  playerEmotion: string;
  kidFriendlyHook: string;
  trigger: string;
  actions: string[];
  rewards: string[];
  sinkAndUpgrade: string;
  nextLoopBridge: string;
  v2CoveragePct: number;
}

export interface CrossSourceReconciliation {
  id: string;
  topic: string;
  conflictSummary: string;
  sourcesCompared: Array<{ source: string; claim: string }>;
  canonicalResolution: string;
  evidenceStatus: EvidenceStatus;
  impactOnV3: string;
}

export interface ScreenRedesignSpec {
  screenId: string;
  name: string;
  materialFamily: MaterialFamily;
  nativeBbox960x560?: { x: number; y: number; w: number; h: number };
  originalRefFiles: string[];
  v2DefectIds: string[];
  layoutZones: Array<{
    zone: string;
    geometry: string;
    contents: string[];
    rules: string[];
  }>;
  mandatoryGuards: string[];
  animationsAndSfx: string[];
}
