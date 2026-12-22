import type {
  BattleStatKey,
  SkillCategory,
  SkillDef,
  SpriteInstance,
  StatStages,
  StatusEffect,
  WeatherType,
} from '../../src/data/types.ts';
import type {
  PvpActionKind,
  PvpActiveSlotState,
  PvpBattleSnapshot,
  PvpBotDifficulty,
  PvpMatchEndReason,
  PvpMode,
  PvpPetSnapshot,
  PvpPlayerSnapshot,
  PvpRoomPhase,
  PvpSelfPetSnapshot,
  PvpShieldSnapshot,
  PvpSkillSnapshot,
  PvpTurnEvent,
  TownMirrorSparRule,
} from '../../shared/protocol.ts';
import {
  STATUS_META,
  WEATHER_META,
  applyStatStage,
  calcDamage,
  calcEndOfTurnStatus,
  calcStats,
  checkPreActionStatus,
  createDefaultStages,
  getEffectiveSpeed,
  getSkill,
  getSpecies,
  isImmuneToStatus,
  resolveTurnOrder,
} from './engineBridge.ts';

export type PvpSide = 'p1' | 'p2';

export interface SubmittedAction {
  action: PvpActionKind;
  index: number;
  isTimeoutAuto?: boolean;
}

export interface PvpSideState {
  side: PvpSide;
  userId: number;
  quwanId: string;
  nickname: string;
  rating: number;
  connected: boolean;
  disconnectedUntil: number | null;
  party: SpriteInstance[];
  statuses: StatusEffect[];
  active: PvpActiveSlotState;
  mustSwitch: boolean;
  pendingAction: SubmittedAction | null;
  isBot?: boolean;
  isTownMirror?: boolean;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
}

export interface PvpBattleState {
  roomId: string;
  roomCode: string | null;
  mode: PvpMode;
  season: string;
  phase: PvpRoomPhase;
  turn: number;
  maxTurns: number;
  weather: WeatherType;
  tieToggle: boolean;
  startedAt: number;
  turnDeadlineAt: number;
  p1: PvpSideState;
  p2: PvpSideState;
  winnerUserId: number | null;
  endReason: PvpMatchEndReason | null;
  isTownMirror?: boolean;
  mirrorTargetQuwanId?: string;
  mirrorRule?: TownMirrorSparRule;
}

export interface TurnResolutionResult {
  turn: number;
  order: [PvpSide, PvpSide] | [PvpSide];
  wasSpeedTie: boolean;
  events: PvpTurnEvent[];
  ended: boolean;
  winnerSide: PvpSide | null;
  endReason: PvpMatchEndReason | null;
}

export const DEFAULT_MAX_PVP_TURNS = 200;

const BATTLE_STAT_KEYS: readonly BattleStatKey[] = ['atk', 'def', 'spatk', 'spdef', 'spd'];
const BATTLE_STAT_LABELS: Record<BattleStatKey, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const VOLATILE_STATUSES: ReadonlySet<StatusEffect> = new Set<StatusEffect>([
  'confuse',
  'stun',
  'bind',
  'leech',
]);

/** Virtual 0-PP fallback attack used strictly when all equipped moves have 0 PP left. */
const STRUGGLE_SKILL: SkillDef = {
  id: '__struggle__',
  name: '全力挣扎',
  type: '普',
  category: '物理',
  power: 45,
  accuracy: 999,
  pp: 1,
  recoil: 0.35,
  description: '招式次数耗尽时的背水一击，会承受反冲伤害。',
  vfx: 'impact',
};

/** Deterministic mulberry32 PRNG suitable for seeded reproducible simulations and matches. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cloneSpriteDeep(s: SpriteInstance): SpriteInstance {
  return {
    ...s,
    ivs: { ...s.ivs },
    evs: { ...s.evs },
    skillIds: [...s.skillIds],
    skillPps: { ...s.skillPps },
    learnedSkillIds: [...s.learnedSkillIds],
    charms: [...s.charms],
  };
}

export function createSideState(params: {
  side: PvpSide;
  userId: number;
  quwanId: string;
  nickname: string;
  rating: number;
  party: readonly SpriteInstance[];
  isBot?: boolean;
  isTownMirror?: boolean;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
}): PvpSideState {
  const cloned = params.party.map((pet) => {
    const c = cloneSpriteDeep(pet);
    const maxHp = calcStats(c).hp;
    c.hp = maxHp;
    for (const sid of c.skillIds) {
      c.skillPps[sid] = getSkill(sid).pp;
    }
    return c;
  });

  return {
    side: params.side,
    userId: params.userId,
    quwanId: params.quwanId,
    nickname: params.nickname,
    rating: params.rating,
    connected: true,
    disconnectedUntil: null,
    party: cloned,
    statuses: cloned.map(() => 'none'),
    active: {
      activeIndex: 0,
      stages: createDefaultStages(),
      shield: null,
      statusTurns: 0,
      lastTakenDamage: 0,
      lastTakenCategory: null,
    },
    mustSwitch: false,
    pendingAction: null,
    ...(params.isBot ? { isBot: true } : {}),
    ...(params.isTownMirror ? { isTownMirror: true } : {}),
    ...(params.botSourceNickname ? { botSourceNickname: params.botSourceNickname } : {}),
    ...(params.botDifficulty ? { botDifficulty: params.botDifficulty } : {}),
  };
}

function petName(pet: SpriteInstance): string {
  return pet.nickname?.trim() || getSpecies(pet.speciesId).name;
}

function shieldLabel(kind: PvpShieldSnapshot['kind']): string {
  switch (kind) {
    case 'holy':
      return '圣盾';
    case 'focus':
      return '聚气';
    case 'charge':
      return '蓄气';
    case 'guard':
    default:
      return '护盾';
  }
}

export function getSide(state: PvpBattleState, side: PvpSide): PvpSideState {
  return side === 'p1' ? state.p1 : state.p2;
}

export function getOpponentSide(side: PvpSide): PvpSide {
  return side === 'p1' ? 'p2' : 'p1';
}

function getActivePet(s: PvpSideState): SpriteInstance {
  const pet = s.party[s.active.activeIndex];
  if (!pet) {
    throw new Error(`[pvp] Missing active pet at index ${s.active.activeIndex} for ${s.side}`);
  }
  return pet;
}

function getActiveStatus(s: PvpSideState): StatusEffect {
  return s.statuses[s.active.activeIndex] ?? 'none';
}

function setActiveStatus(s: PvpSideState, next: StatusEffect): void {
  s.statuses[s.active.activeIndex] = next;
  s.active.statusTurns = 0;
}

export function countAlivePets(s: PvpSideState): number {
  let count = 0;
  for (const pet of s.party) {
    if (pet.hp > 0) count += 1;
  }
  return count;
}

export function findFirstAliveBenchIndex(s: PvpSideState): number {
  for (let i = 0; i < s.party.length; i++) {
    if (i === s.active.activeIndex) continue;
    const pet = s.party[i];
    if (pet && pet.hp > 0) return i;
  }
  return -1;
}

function hasAnySkillPp(pet: SpriteInstance): boolean {
  for (const sid of pet.skillIds) {
    const pp = pet.skillPps[sid] ?? getSkill(sid).pp;
    if (pp > 0) return true;
  }
  return false;
}

/** Whether `side` is required to submit an action on the current turn. */
export function isActionRequired(state: PvpBattleState, side: PvpSide): boolean {
  if (state.phase !== 'active') return false;
  const isSwitchPhase = state.p1.mustSwitch || state.p2.mustSwitch;
  const self = getSide(state, side);
  if (isSwitchPhase) {
    return self.mustSwitch;
  }
  return true;
}

/** Check whether all sides that owe an action for this turn have submitted one. */
export function isTurnReadyToResolve(state: PvpBattleState): boolean {
  if (state.phase !== 'active') return false;
  const needP1 = isActionRequired(state, 'p1');
  const needP2 = isActionRequired(state, 'p2');
  return (!needP1 || state.p1.pendingAction !== null) && (!needP2 || state.p2.pendingAction !== null);
}

/** Validate a client's submitted `{ turn, action, index }` against authoritative state. */
export function validatePlayerAction(
  state: PvpBattleState,
  side: PvpSide,
  turn: number,
  action: PvpActionKind,
  index: number,
): { ok: true } | { ok: false; code: string; message: string } {
  if (state.phase !== 'active') {
    return { ok: false, code: 'ROOM_NOT_ACTIVE', message: '当前对战尚未开始或已结束' };
  }
  if (turn !== state.turn) {
    return {
      ok: false,
      code: 'STALE_TURN',
      message: `回合号已过期（当前为第 ${state.turn} 回合）`,
    };
  }

  const self = getSide(state, side);
  if (action === 'forfeit') {
    return { ok: true };
  }

  const isSwitchPhase = state.p1.mustSwitch || state.p2.mustSwitch;
  if (isSwitchPhase && !self.mustSwitch) {
    return {
      ok: false,
      code: 'WAITING_FOR_OPPONENT_SWITCH',
      message: '请等待对手派出替补精灵',
    };
  }

  if (self.pendingAction !== null) {
    return { ok: false, code: 'ACTION_ALREADY_SUBMITTED', message: '本回合指令已提交，请等待结算' };
  }

  if (self.mustSwitch && action !== 'switch') {
    return {
      ok: false,
      code: 'MUST_SWITCH',
      message: '当前精灵已失去战斗能力，请先切换替补精灵',
    };
  }

  if (action === 'switch') {
    if (!Number.isInteger(index) || index < 0 || index >= self.party.length) {
      return { ok: false, code: 'INVALID_SWITCH_INDEX', message: '替补精灵位置无效' };
    }
    if (index === self.active.activeIndex) {
      return { ok: false, code: 'ALREADY_ACTIVE', message: '该精灵已在场上出战' };
    }
    const target = self.party[index];
    if (!target || target.hp <= 0) {
      return { ok: false, code: 'TARGET_FAINTED', message: '该精灵已失去战斗能力，无法出战' };
    }
    return { ok: true };
  }

  // action === 'skill'
  const activePet = getActivePet(self);
  if (activePet.hp <= 0) {
    return { ok: false, code: 'ACTIVE_FAINTED', message: '当前精灵已倒下，请选择替补出战' };
  }
  if (!Number.isInteger(index) || index < 0 || index >= activePet.skillIds.length) {
    return { ok: false, code: 'INVALID_SKILL_INDEX', message: '招式位置无效' };
  }
  const sid = activePet.skillIds[index];
  if (!sid) {
    return { ok: false, code: 'INVALID_SKILL_INDEX', message: '招式位置无效' };
  }
  const curPp = activePet.skillPps[sid] ?? getSkill(sid).pp;
  if (curPp <= 0 && hasAnySkillPp(activePet)) {
    return { ok: false, code: 'NO_PP_LEFT', message: '该招式次数已用尽，请选择其他招式' };
  }
  return { ok: true };
}

/** Pick deterministic legal default action for 20s turn timeout auto-fallback. */
export function pickDefaultAction(state: PvpBattleState, side: PvpSide): SubmittedAction {
  const self = getSide(state, side);
  if (self.mustSwitch || getActivePet(self).hp <= 0) {
    const benchIdx = findFirstAliveBenchIndex(self);
    if (benchIdx >= 0) {
      return { action: 'switch', index: benchIdx, isTimeoutAuto: true };
    }
    return { action: 'forfeit', index: 0, isTimeoutAuto: true };
  }

  const activePet = getActivePet(self);
  for (let i = 0; i < activePet.skillIds.length; i++) {
    const sid = activePet.skillIds[i];
    if (!sid) continue;
    const pp = activePet.skillPps[sid] ?? getSkill(sid).pp;
    if (pp > 0) {
      return { action: 'skill', index: i, isTimeoutAuto: true };
    }
  }
  // All PP exhausted: index 0 triggers virtual Struggle safely.
  return { action: 'skill', index: 0, isTimeoutAuto: true };
}

function buildPublicPetSnapshot(pet: SpriteInstance, status: StatusEffect): PvpPetSnapshot {
  const sp = getSpecies(pet.speciesId);
  const maxHp = calcStats(pet).hp;
  return {
    uid: pet.uid,
    speciesId: pet.speciesId,
    ...(pet.displaySpeciesId ? { displaySpeciesId: pet.displaySpeciesId } : {}),
    ...(pet.nickname ? { nickname: pet.nickname } : {}),
    level: pet.level,
    gender: pet.gender,
    isShiny: pet.isShiny,
    crownGrade: pet.crownGrade,
    hp: Math.max(0, Math.min(maxHp, pet.hp)),
    maxHp,
    fainted: pet.hp <= 0,
    status: pet.hp <= 0 ? 'none' : status,
    types: sp.types,
  };
}

function buildSelfPetSnapshot(pet: SpriteInstance, status: StatusEffect): PvpSelfPetSnapshot {
  const pub = buildPublicPetSnapshot(pet, status);
  const stats = calcStats(pet);
  const skills: PvpSkillSnapshot[] = pet.skillIds.map((sid) => {
    const sk = getSkill(sid);
    return {
      id: sk.id,
      name: sk.name,
      type: sk.type,
      category: sk.category,
      power: sk.power,
      pp: Math.max(0, pet.skillPps[sid] ?? sk.pp),
      maxPp: sk.pp,
      priority: sk.priority ?? 0,
    };
  });
  return {
    ...pub,
    stats,
    nature: pet.nature,
    skills,
  };
}

function buildPlayerSnapshot(s: PvpSideState): PvpPlayerSnapshot {
  return {
    userId: s.userId,
    quwanId: s.quwanId,
    nickname: s.nickname,
    rating: s.rating,
    connected: s.connected,
    submittedAction: s.pendingAction !== null,
    active: {
      activeIndex: s.active.activeIndex,
      stages: { ...s.active.stages },
      shield: s.active.shield ? { ...s.active.shield } : null,
      statusTurns: s.active.statusTurns,
      lastTakenDamage: s.active.lastTakenDamage,
      lastTakenCategory: s.active.lastTakenCategory,
    },
    party: s.party.map((pet, idx) => buildPublicPetSnapshot(pet, s.statuses[idx] ?? 'none')),
    ...(s.isBot ? { isBot: true } : {}),
    ...(s.isTownMirror ? { isTownMirror: true } : {}),
    ...(s.botSourceNickname ? { botSourceNickname: s.botSourceNickname } : {}),
    ...(s.botDifficulty ? { botDifficulty: s.botDifficulty } : {}),
  };
}

/** Build viewer-scoped `PvpBattleSnapshot` (strictly hides opponent private stats/moves/PP). */
export function buildBattleSnapshot(
  state: PvpBattleState,
  viewerSide: PvpSide,
  nowMs: number,
): PvpBattleSnapshot {
  const self = getSide(state, viewerSide);
  const opp = getSide(state, getOpponentSide(viewerSide));
  const botSideState = state.p1.isBot ? state.p1 : state.p2.isBot ? state.p2 : null;
  return {
    roomId: state.roomId,
    roomCode: state.roomCode,
    mode: state.mode,
    season: state.season,
    phase: state.phase,
    turn: state.turn,
    weather: state.weather,
    tieToggle: state.tieToggle,
    turnDeadlineAt: state.turnDeadlineAt,
    serverTime: nowMs,
    yourSide: viewerSide,
    p1: buildPlayerSnapshot(state.p1),
    p2: buildPlayerSnapshot(state.p2),
    yourParty: self.party.map((pet, idx) =>
      buildSelfPetSnapshot(pet, self.statuses[idx] ?? 'none'),
    ),
    mustSwitch: self.mustSwitch,
    opponentDisconnectedUntil: opp.connected ? null : opp.disconnectedUntil,
    winnerUserId: state.winnerUserId,
    endReason: state.endReason,
    ...(botSideState ? { isBotMatch: true } : {}),
    ...(state.isTownMirror ? { isTownMirror: true } : {}),
    ...(state.mirrorTargetQuwanId ? { mirrorTargetQuwanId: state.mirrorTargetQuwanId } : {}),
    ...(state.mirrorRule ? { mirrorRule: state.mirrorRule } : {}),
    ...(botSideState?.botSourceNickname
      ? { botSourceNickname: botSideState.botSourceNickname }
      : {}),
    ...(botSideState?.botDifficulty ? { botDifficulty: botSideState.botDifficulty } : {}),
  };
}

function performSwitch(
  sideState: PvpSideState,
  targetIndex: number,
  events: PvpTurnEvent[],
  forced: boolean,
): void {
  const prevIdx = sideState.active.activeIndex;
  const prevStatus = sideState.statuses[prevIdx] ?? 'none';
  if (VOLATILE_STATUSES.has(prevStatus)) {
    sideState.statuses[prevIdx] = 'none';
  }

  sideState.active = {
    activeIndex: targetIndex,
    stages: createDefaultStages(),
    shield: null,
    statusTurns: 0,
    lastTakenDamage: 0,
    lastTakenCategory: null,
  };
  sideState.mustSwitch = false;

  const incoming = getActivePet(sideState);
  events.push({
    kind: 'switch',
    side: sideState.side,
    petIndex: targetIndex,
    text: forced
      ? `${sideState.nickname}派出了【${petName(incoming)}】接替出战！`
      : `${sideState.nickname}收回伙伴，换上了【${petName(incoming)}】！`,
  });
}

function executeSkillAction(
  state: PvpBattleState,
  atkSide: PvpSide,
  skillIndex: number,
  rng: () => number,
  events: PvpTurnEvent[],
): void {
  const atkState = getSide(state, atkSide);
  const defSide = getOpponentSide(atkSide);
  const defState = getSide(state, defSide);

  const attacker = getActivePet(atkState);
  const defender = getActivePet(defState);
  if (attacker.hp <= 0 || defender.hp <= 0) return;

  const atkName = petName(attacker);
  const defName = petName(defender);
  const atkMaxHp = calcStats(attacker).hp;

  // 1. Pre-action status check via src/engine/core.ts
  let atkStatus = getActiveStatus(atkState);
  if (atkStatus !== 'none') {
    const pre = checkPreActionStatus(
      atkStatus,
      atkMaxHp,
      rng,
      atkStatus === 'sleep' ? atkState.active.statusTurns : undefined,
    );
    if (pre.clearedStatus) {
      setActiveStatus(atkState, 'none');
      const prevSt = atkStatus;
      atkStatus = 'none';
      if (pre.canAct) {
        events.push({
          kind: 'status_clear',
          side: atkSide,
          status: prevSt,
          text: `【${atkName}】${pre.message ?? '恢复了正常状态！'}`,
        });
      }
    } else if (atkStatus === 'sleep') {
      atkState.active.statusTurns += 1;
    }

    if (!pre.canAct) {
      events.push({
        kind: 'status_check',
        side: atkSide,
        status: pre.clearedStatus ? 'none' : atkStatus,
        ...(pre.selfDamage > 0 ? { damage: pre.selfDamage } : {}),
        text: `【${atkName}】${pre.message ?? '暂时无法行动！'}`,
      });
      if (pre.selfDamage > 0) {
        attacker.hp = Math.max(0, attacker.hp - pre.selfDamage);
        if (attacker.hp <= 0) {
          atkState.statuses[atkState.active.activeIndex] = 'none';
          events.push({
            kind: 'faint',
            side: atkSide,
            petIndex: atkState.active.activeIndex,
            text: `【${atkName}】体力耗尽倒下了！`,
          });
        }
      }
      return;
    }
  }

  // 2. Resolve skill & deduct PP (or virtual Struggle when all PP exhausted)
  const rawSid = attacker.skillIds[skillIndex] ?? attacker.skillIds[0];
  const allZeroPp = !hasAnySkillPp(attacker);
  const sk: SkillDef =
    allZeroPp || !rawSid ? STRUGGLE_SKILL : getSkill(rawSid);

  if (sk.id !== STRUGGLE_SKILL.id) {
    const curPp = attacker.skillPps[sk.id] ?? sk.pp;
    if (curPp > 0) {
      attacker.skillPps[sk.id] = curPp - 1;
    }
  }

  events.push({
    kind: 'skill_use',
    side: atkSide,
    skillId: sk.id,
    text: `【${atkName}】使出了「${sk.name}」！`,
  });

  // 3. Accuracy check (matching BattleStage.tsx)
  const accBase = sk.accuracy <= 0 || sk.accuracy >= 999 ? 100 : sk.accuracy;
  const effAcc = atkStatus === 'mad' ? Math.max(45, accBase * 0.85) : accBase;
  const isSelfOnly =
    sk.category === '变化' &&
    !sk.halfHp &&
    !sk.fixedDamage &&
    !sk.counter &&
    !sk.equalizeHp &&
    (!sk.status || sk.status.target === 'self') &&
    !sk.statChanges?.some((c) => c.target === 'enemy');

  if (!isSelfOnly && effAcc < 100 && rng() * 100 > effAcc) {
    events.push({
      kind: 'miss',
      side: atkSide,
      skillId: sk.id,
      text: `【${atkName}】的「${sk.name}」被灵活躲开了！`,
    });
    return;
  }

  const isDamaging =
    sk.category !== '变化' ||
    Boolean(sk.halfHp || sk.fixedDamage || sk.counter || sk.equalizeHp);
  const atkStages: StatStages = atkState.active.stages;
  const defStages: StatStages = defState.active.stages;
  let defStatus = getActiveStatus(defState);

  // 4. Damage via src/engine/core.ts calcDamage
  if (isDamaging) {
    const defShield = defState.active.shield;
    const atkShield = atkState.active.shield;
    const res = calcDamage(attacker, defender, sk, state.weather, atkStages, defStages, {
      rng,
      attackerStatus: atkStatus,
      defenderStatus: defStatus,
      defenderShieldReduce: defShield?.reduceRatio,
      attackerChargeCrit: atkShield?.kind === 'focus' || atkShield?.kind === 'charge',
      lastTakenDamage: atkState.active.lastTakenDamage,
      lastTakenCategory: atkState.active.lastTakenCategory,
    });

    const dmg = Math.max(0, res.damage);
    defender.hp = Math.max(0, defender.hp - dmg);
    defState.active.lastTakenDamage = dmg;
    defState.active.lastTakenCategory = sk.category as SkillCategory;

    const effTxt = res.immune
      ? '攻击无效！固定造成了 1 点伤害！'
      : res.note
        ? res.note
        : `${res.isCrit ? '会心一击！' : ''}${res.hits > 1 ? `连击 ${res.hits} 次，` : ''}对【${defName}】造成 ${dmg} 点伤害！${
            res.effectiveness >= 4
              ? '超级克制！'
              : res.tag === 'strong'
                ? '效果拔群！'
                : res.tag === 'weak'
                  ? '效果微弱。'
                  : ''
          }${res.statusBonusTriggered ? '状态连携威力翻倍！' : ''}${
            res.shieldBlocked ? '护盾削减了部分伤害！' : ''
          }`;

    events.push({
      kind: 'damage',
      side: defSide,
      skillId: sk.id,
      damage: dmg,
      effectiveness: res.effectiveness,
      effectivenessTag: res.tag,
      isCrit: res.isCrit,
      hits: res.hits,
      petIndex: defState.active.activeIndex,
      text: effTxt,
    });

    // Fire skill thaws frozen defender
    if (sk.type === '火' && defStatus === 'freeze' && defender.hp > 0) {
      setActiveStatus(defState, 'none');
      defStatus = 'none';
      events.push({
        kind: 'status_clear',
        side: defSide,
        status: 'freeze',
        text: `烈火融化了寒冰，【${defName}】解除了冰冻！`,
      });
    }

    // Drain / equalize heal
    if (res.drainHeal > 0 && attacker.hp > 0) {
      const healed = Math.min(atkMaxHp - attacker.hp, res.drainHeal);
      if (healed > 0) {
        attacker.hp += healed;
        events.push({
          kind: 'heal',
          side: atkSide,
          heal: healed,
          petIndex: atkState.active.activeIndex,
          text: `【${atkName}】吸取并回复了 ${healed} 点体力！`,
        });
      }
    }

    // Recoil / equalize drop
    if (res.recoilDamage > 0 && attacker.hp > 0) {
      attacker.hp = Math.max(0, attacker.hp - res.recoilDamage);
      events.push({
        kind: 'damage',
        side: atkSide,
        damage: res.recoilDamage,
        petIndex: atkState.active.activeIndex,
        text: `【${atkName}】承受了 ${res.recoilDamage} 点反冲伤害！`,
      });
    }

    if (defender.hp <= 0) {
      defState.statuses[defState.active.activeIndex] = 'none';
      events.push({
        kind: 'faint',
        side: defSide,
        petIndex: defState.active.activeIndex,
        text: `【${defName}】失去战斗能力！`,
      });
    }
    if (attacker.hp <= 0) {
      atkState.statuses[atkState.active.activeIndex] = 'none';
      events.push({
        kind: 'faint',
        side: atkSide,
        petIndex: atkState.active.activeIndex,
        text: `【${atkName}】因反冲倒下了！`,
      });
    }
    if (defender.hp <= 0 || attacker.hp <= 0) {
      return;
    }
  }

  // 5. Secondary effects (mirroring BattleStage.tsx)
  if (sk.healRatio && attacker.hp > 0) {
    let amt = Math.max(1, Math.floor(atkMaxHp * sk.healRatio));
    if (atkStatus === 'bruise') {
      amt = Math.max(1, Math.floor(amt * 0.5));
    }
    const healed = Math.min(atkMaxHp - attacker.hp, amt);
    attacker.hp += healed;
    events.push({
      kind: 'heal',
      side: atkSide,
      heal: healed,
      petIndex: atkState.active.activeIndex,
      text:
        healed > 0
          ? `【${atkName}】回复了 ${healed} 点体力！`
          : `【${atkName}】的体力已经是满的啦！`,
    });
  }

  if (sk.cleanseSelf && atkStatus !== 'none') {
    const prev = atkStatus;
    setActiveStatus(atkState, 'none');
    atkStatus = 'none';
    events.push({
      kind: 'status_clear',
      side: atkSide,
      status: prev,
      text: `【${atkName}】清除了身上的异常状态！`,
    });
  }

  if (sk.shield) {
    const nextShield: PvpShieldSnapshot = {
      kind: sk.shield.kind,
      turnsLeft: sk.shield.turns,
      reduceRatio: sk.shield.reduceRatio,
    };
    atkState.active.shield = nextShield;
    events.push({
      kind: 'shield_apply',
      side: atkSide,
      text: `【${atkName}】展开了${shieldLabel(nextShield.kind)}（持续 ${nextShield.turnsLeft} 回合）！`,
    });
  }

  if (sk.weather && sk.weather !== state.weather) {
    state.weather = sk.weather;
    events.push({
      kind: 'weather_change',
      side: atkSide,
      text: `场地天气变为【${WEATHER_META[sk.weather].label}】！`,
    });
  }

  if (sk.invertDebuffs) {
    let flipped = false;
    for (const k of BATTLE_STAT_KEYS) {
      if (atkStages[k] < 0) {
        atkStages[k] = -atkStages[k];
        flipped = true;
      }
    }
    if (flipped) {
      events.push({
        kind: 'stage_change',
        side: atkSide,
        text: `【${atkName}】将所有下降的能力反转为强化！`,
      });
    }
  }

  if (sk.statChanges && sk.statChanges.length > 0) {
    const msgs: string[] = [];
    for (const ch of sk.statChanges) {
      if (rng() > (ch.chance ?? 1)) continue;
      const isSelf = ch.target === 'self';
      const delta = applyStatStage(isSelf ? atkStages : defStages, ch.stat, ch.stages);
      if (delta !== 0) {
        const label = BATTLE_STAT_LABELS[ch.stat];
        msgs.push(
          `【${isSelf ? atkName : defName}】${label}${delta > 0 ? '提升' : '下降'}${Math.abs(delta)}级`,
        );
      }
    }
    if (msgs.length > 0) {
      events.push({
        kind: 'stage_change',
        side: atkSide,
        text: `${msgs.join('，')}！`,
      });
    }
  }

  if (sk.drainPp && sk.drainPp > 0 && defender.hp > 0) {
    for (const dsid of defender.skillIds) {
      const cur = defender.skillPps[dsid] ?? getSkill(dsid).pp;
      defender.skillPps[dsid] = Math.max(0, cur - sk.drainPp);
    }
    events.push({
      kind: 'stage_change',
      side: defSide,
      text: `【${defName}】全部招式剩余次数减少了 ${sk.drainPp} 点！`,
    });
  }

  if (sk.status && defender.hp > 0 && rng() <= sk.status.chance) {
    const targetSelf = sk.status.target === 'self';
    const targetState = targetSelf ? atkState : defState;
    const targetPet = targetSelf ? attacker : defender;
    const curStatus = targetSelf ? atkStatus : defStatus;
    const targetTypes = getSpecies(targetPet.speciesId).types;
    if (curStatus === 'none' && !isImmuneToStatus(targetTypes, sk.status.effect)) {
      setActiveStatus(targetState, sk.status.effect);
      const sl = STATUS_META[sk.status.effect].label;
      events.push({
        kind: 'status_apply',
        side: targetState.side,
        status: sk.status.effect,
        text: `【${petName(targetPet)}】陷入了【${sl}】状态！`,
      });
    } else if (!isDamaging && isImmuneToStatus(targetTypes, sk.status.effect)) {
      events.push({
        kind: 'status_check',
        side: targetState.side,
        text: `【${petName(targetPet)}】天生免疫【${STATUS_META[sk.status.effect].label}】！`,
      });
    }
  }
}

function finalizePostTurnState(
  state: PvpBattleState,
  resolvedTurn: number,
  order: [PvpSide, PvpSide] | [PvpSide],
  wasSpeedTie: boolean,
  events: PvpTurnEvent[],
): TurnResolutionResult {
  const p1Alive = countAlivePets(state.p1);
  const p2Alive = countAlivePets(state.p2);

  state.p1.pendingAction = null;
  state.p2.pendingAction = null;

  if (p1Alive === 0 && p2Alive === 0) {
    state.phase = 'ended';
    state.winnerUserId = null;
    state.endReason = 'draw';
    return {
      turn: resolvedTurn,
      order,
      wasSpeedTie,
      events,
      ended: true,
      winnerSide: null,
      endReason: 'draw',
    };
  }

  if (p1Alive === 0) {
    state.phase = 'ended';
    state.winnerUserId = state.p2.userId;
    state.endReason = 'ko';
    return {
      turn: resolvedTurn,
      order,
      wasSpeedTie,
      events,
      ended: true,
      winnerSide: 'p2',
      endReason: 'ko',
    };
  }

  if (p2Alive === 0) {
    state.phase = 'ended';
    state.winnerUserId = state.p1.userId;
    state.endReason = 'ko';
    return {
      turn: resolvedTurn,
      order,
      wasSpeedTie,
      events,
      ended: true,
      winnerSide: 'p1',
      endReason: 'ko',
    };
  }

  if (resolvedTurn >= state.maxTurns) {
    state.phase = 'ended';
    state.winnerUserId = null;
    state.endReason = 'draw';
    return {
      turn: resolvedTurn,
      order,
      wasSpeedTie,
      events,
      ended: true,
      winnerSide: null,
      endReason: 'draw',
    };
  }

  state.p1.mustSwitch = getActivePet(state.p1).hp <= 0;
  state.p2.mustSwitch = getActivePet(state.p2).hp <= 0;
  state.turn = resolvedTurn + 1;

  return {
    turn: resolvedTurn,
    order,
    wasSpeedTie,
    events,
    ended: false,
    winnerSide: null,
    endReason: null,
  };
}

/**
 * Resolve one authoritative PVP turn (forced switch, forfeit, or simultaneous skill/switch).
 * Purely deterministic when supplied with a seeded `rng`.
 */
export function resolveBattleStep(
  state: PvpBattleState,
  rng: () => number,
): TurnResolutionResult {
  const resolvedTurn = state.turn;
  const events: PvpTurnEvent[] = [];

  const a1 = state.p1.pendingAction;
  const a2 = state.p2.pendingAction;

  // Record timeout auto-fallback notices cleanly before resolving effects
  if (a1?.isTimeoutAuto) {
    events.push({
      kind: 'timeout_auto',
      side: 'p1',
      text: `${state.p1.nickname}思考超时，系统已自动代选默认操作！`,
    });
  }
  if (a2?.isTimeoutAuto) {
    events.push({
      kind: 'timeout_auto',
      side: 'p2',
      text: `${state.p2.nickname}思考超时，系统已自动代选默认操作！`,
    });
  }

  // 1. Handle forfeits immediately
  const p1Forfeit = a1?.action === 'forfeit';
  const p2Forfeit = a2?.action === 'forfeit';
  if (p1Forfeit || p2Forfeit) {
    state.p1.pendingAction = null;
    state.p2.pendingAction = null;
    state.phase = 'ended';
    if (p1Forfeit && p2Forfeit) {
      events.push({
        kind: 'forfeit',
        side: 'p1',
        text: `${state.p1.nickname}与${state.p2.nickname}同时选择认输，本局平局！`,
      });
      state.winnerUserId = null;
      state.endReason = 'draw';
      return {
        turn: resolvedTurn,
        order: ['p1', 'p2'],
        wasSpeedTie: false,
        events,
        ended: true,
        winnerSide: null,
        endReason: 'draw',
      };
    }
    const loserSide: PvpSide = p1Forfeit ? 'p1' : 'p2';
    const winnerSide: PvpSide = p1Forfeit ? 'p2' : 'p1';
    const loser = getSide(state, loserSide);
    const winner = getSide(state, winnerSide);
    events.push({
      kind: 'forfeit',
      side: loserSide,
      text: `${loser.nickname}选择认输，${winner.nickname}获得胜利！`,
    });
    state.winnerUserId = winner.userId;
    state.endReason = 'forfeit';
    return {
      turn: resolvedTurn,
      order: [loserSide],
      wasSpeedTie: false,
      events,
      ended: true,
      winnerSide,
      endReason: 'forfeit',
    };
  }

  // 2. Handle forced-switch turn (no attacks, no end-of-turn ticks)
  if (state.p1.mustSwitch || state.p2.mustSwitch) {
    const switched: PvpSide[] = [];
    if (state.p1.mustSwitch && a1?.action === 'switch') {
      performSwitch(state.p1, a1.index, events, true);
      switched.push('p1');
    }
    if (state.p2.mustSwitch && a2?.action === 'switch') {
      performSwitch(state.p2, a2.index, events, true);
      switched.push('p2');
    }
    const order: [PvpSide, PvpSide] | [PvpSide] =
      switched.length === 2
        ? [switched[0] ?? 'p1', switched[1] ?? 'p2']
        : [switched[0] ?? 'p1'];
    state.p1.active.lastTakenDamage = 0;
    state.p1.active.lastTakenCategory = null;
    state.p2.active.lastTakenDamage = 0;
    state.p2.active.lastTakenCategory = null;
    return finalizePostTurnState(state, resolvedTurn, order, false, events);
  }

  // 3. Normal simultaneous turn
  const act1 = a1 ?? pickDefaultAction(state, 'p1');
  const act2 = a2 ?? pickDefaultAction(state, 'p2');

  // Reset per-turn taken damage trackers (used by counter skills like 复仇意志)
  state.p1.active.lastTakenDamage = 0;
  state.p1.active.lastTakenCategory = null;
  state.p2.active.lastTakenDamage = 0;
  state.p2.active.lastTakenCategory = null;

  const p1Pet = getActivePet(state.p1);
  const p2Pet = getActivePet(state.p2);
  const p1Spd = getEffectiveSpeed(p1Pet, state.p1.active.stages, getActiveStatus(state.p1));
  const p2Spd = getEffectiveSpeed(p2Pet, state.p2.active.stages, getActiveStatus(state.p2));

  // Voluntary switches out-prioritize all skills (+6 priority)
  const getPriority = (pet: SpriteInstance, act: SubmittedAction): number => {
    if (act.action === 'switch') return 6;
    if (!hasAnySkillPp(pet)) return 0;
    const sid = pet.skillIds[act.index];
    return sid ? (getSkill(sid).priority ?? 0) : 0;
  };

  const p1Prio = getPriority(p1Pet, act1);
  const p2Prio = getPriority(p2Pet, act2);

  const ordRes = resolveTurnOrder(p1Spd, p1Prio, p2Spd, p2Prio, state.tieToggle);
  state.tieToggle = ordRes.nextTieToggle;

  const firstSide: PvpSide = ordRes.first === 'A' ? 'p1' : 'p2';
  const secondSide: PvpSide = getOpponentSide(firstSide);
  const order: [PvpSide, PvpSide] = [firstSide, secondSide];

  const runAction = (side: PvpSide, act: SubmittedAction): void => {
    const s = getSide(state, side);
    if (act.action === 'switch') {
      const target = s.party[act.index];
      if (target && target.hp > 0 && act.index !== s.active.activeIndex) {
        performSwitch(s, act.index, events, false);
      }
      return;
    }
    if (act.action === 'skill') {
      executeSkillAction(state, side, act.index, rng, events);
    }
  };

  runAction(firstSide, firstSide === 'p1' ? act1 : act2);
  runAction(secondSide, secondSide === 'p1' ? act1 : act2);

  // 4. End-of-turn status ticks & shield expiry (using firstSide -> secondSide order)
  for (const side of order) {
    const s = getSide(state, side);
    const opp = getSide(state, getOpponentSide(side));
    const pet = getActivePet(s);
    if (pet.hp > 0) {
      const st = getActiveStatus(s);
      const maxHp = calcStats(pet).hp;
      const tick = calcEndOfTurnStatus(maxHp, st);
      if (tick.damage > 0) {
        pet.hp = Math.max(0, pet.hp - tick.damage);
        events.push({
          kind: 'end_of_turn_status',
          side,
          status: st,
          damage: tick.damage,
          petIndex: s.active.activeIndex,
          text: `【${petName(pet)}】${tick.label}，损失了 ${tick.damage} 点体力！`,
        });

        if (tick.healOpponent > 0) {
          const oppPet = getActivePet(opp);
          if (oppPet.hp > 0) {
            const oppMaxHp = calcStats(oppPet).hp;
            let healAmt = tick.healOpponent;
            if (getActiveStatus(opp) === 'bruise') {
              healAmt = Math.max(1, Math.floor(healAmt * 0.5));
            }
            const healed = Math.min(oppMaxHp - oppPet.hp, healAmt);
            if (healed > 0) {
              oppPet.hp += healed;
              events.push({
                kind: 'heal',
                side: opp.side,
                heal: healed,
                petIndex: opp.active.activeIndex,
                text: `【${petName(oppPet)}】吸收寄生体力，回复了 ${healed} 点体力！`,
              });
            }
          }
        }

        if (pet.hp <= 0) {
          s.statuses[s.active.activeIndex] = 'none';
          events.push({
            kind: 'faint',
            side,
            petIndex: s.active.activeIndex,
            text: `【${petName(pet)}】失去战斗能力！`,
          });
        }
      }
    }

    if (s.active.shield) {
      s.active.shield.turnsLeft -= 1;
      if (s.active.shield.turnsLeft <= 0) {
        s.active.shield = null;
      }
    }
  }

  return finalizePostTurnState(state, resolvedTurn, order, ordRes.wasTie, events);
}
