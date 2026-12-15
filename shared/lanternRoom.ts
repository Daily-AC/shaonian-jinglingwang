import type { Lamp } from './lanternGame.ts';

export type LanternMember = {
  speciesId: string;
  displaySpeciesId?: string;
  isShiny: boolean;
};

export type LanternPair = [Lamp, Lamp];
export type LanternRoom = {
  code: string;
  gameId: string;
  seed: number;
  side: 0 | 1;
  members: [LanternMember, LanternMember | null];
  moves: LanternPair[];
  pending: [Lamp | null, Lamp | null];
  phase: 'waiting' | 'playing' | 'won' | 'lost' | 'left';
  rematchReady: [boolean, boolean];
  /** A completed result remains visible after a partner closes the game. */
  peerLeft?: true;
};

// Entry retries carry the same requestId. Once seated, gameId and turn are
// the idempotency keys. The client never supplies a score, species or outcome.
export type LanternCommand =
  | { action: 'sync' }
  | { action: 'create'; uid: string; requestId: string }
  | { action: 'join'; code: string; uid: string; requestId: string }
  | { action: 'choose'; gameId: string; turn: number; lamp: Lamp }
  | { action: 'rematch'; gameId: string }
  | { action: 'leave'; gameId: string };

export interface LanternReply {
  ok: true;
  room: LanternRoom | null;
}
