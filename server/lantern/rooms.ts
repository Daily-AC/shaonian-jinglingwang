import { randomInt, randomUUID } from 'node:crypto';
import { isLamp, lanternWatch, WATCH_LIMIT } from '../../shared/lanternGame.ts';
import type { LanternCommand, LanternMember, LanternRoom } from '../../shared/lanternRoom.ts';
import { SPECIES } from '../../src/data/sprites.ts';
import { isSpriteShiny } from '../../src/engine/core.ts';
import type { AppDatabase } from '../db.ts';
import { isLegalDisplaySpecies } from '../pvp/roster.ts';
import { assertSlotEffect, RetiredSlotError } from '../slotVersions.ts';

export interface LanternActor {
  userId: number;
  sessionHash: string;
  slotIndex: 0 | 1 | 2;
  version: number;
}

interface Seat {
  actor: LanternActor;
  member: LanternMember;
}

type Game = Omit<LanternRoom, 'side' | 'members'> & {
  seats: [Seat, Seat | null];
  expires: number;
  previousGameId?: string;
};

const IDLE_MS = 10 * 60_000;
const MAX_ROOMS = 512;

export class LanternError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function parse(input: Record<string, unknown>): LanternCommand {
  const { action, code, requestId, uid, gameId, turn, lamp } = input;
  if (action === 'sync') return { action };
  if (action === 'create' || action === 'join') {
    if (
      typeof uid !== 'string' ||
      !uid ||
      uid.length > 128 ||
      typeof requestId !== 'string' ||
      !/^[A-Za-z0-9_-]{12,64}$/.test(requestId)
    ) {
      throw new LanternError(400, 'INVALID_MEMBER', '选一只随身伙伴来守灯吧。');
    }
    if (action === 'create') return { action, uid, requestId };
    if (typeof code !== 'string' || !/^[1-9]\d{5}$/.test(code)) {
      throw new LanternError(400, 'INVALID_CODE', '房号是六位数字。');
    }
    return { action, uid, requestId, code };
  }
  if (typeof gameId === 'string' && gameId.length === 36) {
    if (action === 'leave' || action === 'rematch') return { action, gameId };
    if (
      action === 'choose' &&
      isLamp(lamp) &&
      typeof turn === 'number' &&
      Number.isInteger(turn) &&
      turn >= 0 &&
      turn < WATCH_LIMIT
    ) {
      return { action, gameId, turn, lamp };
    }
  }
  throw new LanternError(400, 'INVALID_LANTERN_ACTION', '这一步没有认出来，再试一次吧。');
}

const stale = () => new LanternError(409, 'LANTERN_CHANGED', '这一局有变化，正在刷新灯阵。');
const unavailable = () => new LanternError(404, 'LANTERN_UNAVAILABLE', '没有找到空位，请和朋友核对房号。');

/** A single server owns short-lived games. No writes to saves or accounts. */
export class LanternRooms {
  private readonly byCode = new Map<string, Game>();
  private readonly byUser = new Map<number, Game>();
  // Small tombstones prevent a delayed duplicate create or join from resurrecting a room.
  private readonly entries = new Map<string, number>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly liveSession;

  private readonly db: AppDatabase;
  private readonly now: () => number;

  constructor(db: AppDatabase, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
    this.liveSession = db
      .getRawDb()
      .prepare(
        'SELECT 1 FROM sessions WHERE user_id = ? AND token_hash = ? AND replaced_at IS NULL AND expires_at > ?',
      );
    this.timer = setInterval(() => this.sweep(), 30_000);
    this.timer.unref();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.byCode.clear();
    this.byUser.clear();
    this.entries.clear();
  }

  private sweep(): void {
    const now = this.now();
    for (const room of this.byCode.values()) {
      if (room.expires <= now) this.discard(room);
    }
    for (const [key, expires] of this.entries) {
      if (expires <= now) this.entries.delete(key);
    }
  }

  // A former participant may already be waiting in a different room.
  private releaseSeat(room: Game, userId: number): void {
    if (this.byUser.get(userId) === room) this.byUser.delete(userId);
  }

  private discard(room: Game): void {
    this.byCode.delete(room.code);
    for (const seat of room.seats) {
      if (seat) this.releaseSeat(room, seat.actor.userId);
    }
  }

  private detach(room: Game, userId: number): void {
    this.releaseSeat(room, userId);
    // The second confirmation may arrive one poll before the partner sees it.
    // Never replace a finished board with an early departure.
    if (room.phase === 'won' || room.phase === 'lost') room.peerLeft = true;
    else room.phase = 'left';
    room.pending = [null, null];
    room.rematchReady = [false, false];
    if (!room.seats.some((s) => s && this.byUser.get(s.actor.userId) === room)) this.discard(room);
  }

  private valid(actor: LanternActor): boolean {
    const { userId, sessionHash, slotIndex, version } = actor;
    if (!this.liveSession.get(userId, sessionHash, new Date(this.now()).toISOString())) return false;
    try {
      assertSlotEffect(this.db.getRawDb(), userId, slotIndex, version);
      return true;
    } catch (error) {
      if (error instanceof RetiredSlotError) return false;
      throw error;
    }
  }

  // Validate the original occupant on a partner's poll too. An idle tab cannot
  // keep a deleted character or replaced session playing.
  private current(room: Game | undefined): Game | undefined {
    if (!room) return;
    if (room.expires <= this.now()) {
      this.discard(room);
      return;
    }
    for (const seat of room.seats) {
      if (seat && this.byUser.get(seat.actor.userId) === room && !this.valid(seat.actor)) {
        this.detach(room, seat.actor.userId);
      }
    }
    return this.byCode.get(room.code);
  }

  private member(actor: LanternActor, uid: string): LanternMember {
    const save = this.db.getSaveSlot(actor.userId, actor.slotIndex)?.save;
    const caught = save?.stats?.wildCaught;
    if (
      !save ||
      save.isDemoMemory ||
      !(
        (typeof caught === 'number' && Number.isSafeInteger(caught) && caught > 0) ||
        save.badges.length > 0
      )
    ) {
      throw new LanternError(403, 'LANTERN_LOCKED', '先去野外收服一只伙伴，再来一起守灯吧。');
    }
    const pet = save.party.find((p) => p.uid === uid);
    if (!pet || !Object.hasOwn(SPECIES, pet.speciesId)) {
      throw new LanternError(400, 'INVALID_MEMBER', '随身伙伴变了，重新选一只吧。');
    }
    const display = pet.displaySpeciesId;
    return {
      speciesId: pet.speciesId,
      isShiny: isSpriteShiny(pet),
      ...(typeof display === 'string' &&
      Object.hasOwn(SPECIES, display) &&
      isLegalDisplaySpecies(pet.speciesId, display)
        ? { displaySpeciesId: display }
        : {}),
    };
  }

  private snapshot(room: Game, side: 0 | 1): LanternRoom {
    const { code, gameId, seed, phase, seats, moves, pending, rematchReady } = room;
    return {
      code,
      gameId,
      seed,
      phase,
      side,
      ...(room.peerLeft ? { peerLeft: true } : {}),
      members: [{ ...seats[0].member }, seats[1] ? { ...seats[1].member } : null],
      moves: moves.map(([a, b]) => [a, b]),
      pending: [...pending],
      rematchReady: [...rematchReady],
    };
  }

  private newGame(seats: Game['seats'], code: string, previousGameId?: string): Game {
    const room: Game = {
      code,
      seats,
      previousGameId,
      gameId: randomUUID(),
      seed: randomInt(1, 2 ** 32),
      phase: seats[1] ? 'playing' : 'waiting',
      pending: [null, null],
      moves: [],
      rematchReady: [false, false],
      expires: this.now() + IDLE_MS,
    };
    this.byCode.set(code, room);
    for (const seat of seats) if (seat) this.byUser.set(seat.actor.userId, room);
    return room;
  }

  private enter(
    actor: LanternActor,
    cmd: Extract<LanternCommand, { action: 'create' | 'join' }>,
  ): LanternRoom | null {
    const key = actor.sessionHash + ':' + actor.slotIndex + ':' + cmd.requestId;
    if ((this.entries.get(key) ?? 0) > this.now()) return null;
    if (this.entries.size >= MAX_ROOMS * 16) {
      throw new LanternError(503, 'LANTERN_BUSY', '街灯太热闹了，稍后再来吧。');
    }
    const member = this.member(actor, cmd.uid);
    const seat = { actor, member };
    let room: Game;
    if (cmd.action === 'join') {
      const host = this.current(this.byCode.get(cmd.code));
      if (!host || host.phase !== 'waiting' || host.seats[0].actor.userId === actor.userId)
        throw unavailable();
      host.seats[1] = seat;
      host.phase = 'playing';
      host.expires = this.now() + IDLE_MS;
      this.byUser.set(actor.userId, host);
      room = host;
    } else {
      if (this.byCode.size >= MAX_ROOMS) this.sweep();
      if (this.byCode.size >= MAX_ROOMS) {
        throw new LanternError(503, 'LANTERN_BUSY', '街灯都有人守了，稍后再来吧。');
      }
      let code: string;
      do {
        code = String(randomInt(100000, 1000000));
      } while (this.byCode.has(code));
      room = this.newGame([seat, null], code);
    }
    this.entries.set(key, this.now() + IDLE_MS);
    return this.snapshot(room, cmd.action === 'join' ? 1 : 0);
  }

  // No account, player name, room identifier or session is included in a keepsake.
  winningPair(actor: LanternActor, gameId: string): [LanternMember, LanternMember] | null {
    const room = this.byUser.get(actor.userId);
    if (!room || !room.seats[1] || !this.hasWon(actor, gameId)) return null;
    return [{ ...room.seats[0].member }, { ...room.seats[1].member }];
  }

  hasWon(actor: LanternActor, gameId: string): boolean {
    const room = this.byUser.get(actor.userId);
    if (!room || room.gameId !== gameId || room.phase !== 'won' || room.expires <= this.now()) return false;
    return (
      this.valid(actor) &&
      room.seats.some(
        (seat) =>
          seat &&
          seat.actor.userId === actor.userId &&
          seat.actor.sessionHash === actor.sessionHash &&
          seat.actor.slotIndex === actor.slotIndex &&
          this.valid(seat.actor),
      )
    );
  }

  handle(actor: LanternActor, input: Record<string, unknown>): LanternRoom | null {
    assertSlotEffect(this.db.getRawDb(), actor.userId, actor.slotIndex, actor.version);
    const cmd = parse(input);
    const current = this.current(this.byUser.get(actor.userId));
    const room = this.byUser.get(actor.userId) === current ? current : undefined;
    const entering = cmd.action === 'create' || cmd.action === 'join';
    if (!room) {
      if (entering) return this.enter(actor, cmd);
      if (cmd.action === 'sync' || cmd.action === 'leave') return null;
      throw stale();
    }
    const side = room.seats[0].actor.userId === actor.userId ? 0 : 1;
    const seat = room.seats[side]!;
    if (seat.actor.slotIndex !== actor.slotIndex || seat.actor.sessionHash !== actor.sessionHash) {
      if (cmd.action === 'sync') return null;
      throw new LanternError(409, 'LANTERN_OTHER_ROLE', '先让另一位训练师离开守灯房间。');
    }
    if (cmd.action === 'sync') return this.snapshot(room, side);
    if (entering) {
      if (room.phase === 'left' || room.peerLeft) {
        this.detach(room, actor.userId);
        return this.enter(actor, cmd);
      }
      if (
        (cmd.action === 'create' && side === 0) ||
        (cmd.action === 'join' && side === 1 && cmd.code === room.code)
      ) {
        return this.snapshot(room, side);
      }
      throw new LanternError(409, 'ALREADY_SEATED', '你已在守灯房间里了。');
    }
    if (cmd.gameId !== room.gameId) {
      if (cmd.action === 'rematch' && cmd.gameId === room.previousGameId) return this.snapshot(room, side);
      throw stale();
    }
    if (cmd.action === 'leave') {
      this.detach(room, actor.userId);
      return null;
    }
    if (cmd.action === 'rematch') {
      if (room.peerLeft || (room.phase !== 'won' && room.phase !== 'lost')) throw stale();
      if (!room.rematchReady[side]) {
        room.rematchReady[side] = true;
        room.expires = this.now() + IDLE_MS;
      }
      if (room.rematchReady[0] && room.rematchReady[1]) {
        return this.snapshot(this.newGame(room.seats, room.code, room.gameId), side);
      }
      return this.snapshot(room, side);
    }
    if (cmd.turn !== room.moves.length || room.phase !== 'playing') {
      if (room.moves[cmd.turn]?.[side] === cmd.lamp) return this.snapshot(room, side);
      throw stale();
    }
    if (room.pending[side] !== null) {
      if (room.pending[side] !== cmd.lamp) throw stale();
      return this.snapshot(room, side);
    }
    room.pending[side] = cmd.lamp;
    room.expires = this.now() + IDLE_MS;
    const [a, b] = room.pending;
    if (a !== null && b !== null) {
      room.moves.push([a, b]);
      room.pending = [null, null];
      room.phase = lanternWatch(room.seed, room.moves).outcome;
    }
    return this.snapshot(room, side);
  }
}
