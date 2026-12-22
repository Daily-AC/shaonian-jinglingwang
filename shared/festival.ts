import type { SaveSlot } from '../src/data/types.ts';
import { isLamp, lanternWatch, WATCH_LIMIT, type Lamp, type LanternMove } from './lanternGame.ts';
import type { LanternMember } from './lanternRoom.ts';

export const FESTIVAL_FLAG = 'windchimeFestival';
export const FESTIVAL_REWARD = 'dianmiemie';
export const FESTIVAL_EVOLUTION = 'jingdianlingyang';
export const STREET_NAMES = ['风铃街', '流萤桥', '摘星台'] as const;
export const CHIMES_PER_SONG = 3;
export const STREETS = [0, 1, 2] as const;
export type Street = (typeof STREETS)[number];

export interface FestivalPhoto {
  pair: [LanternMember, LanternMember];
  street: Street;
}
export type PhotoChoice = { action: 'remove' } | { action: 'hang'; street: Street; gameId: string };

function isPortrait(value: unknown): value is LanternMember {
  return (
    !!value &&
    typeof value === 'object' &&
    'speciesId' in value &&
    typeof value.speciesId === 'string' &&
    /^[a-zA-Z0-9_]{1,80}$/.test(value.speciesId) &&
    'isShiny' in value &&
    typeof value.isShiny === 'boolean' &&
    (!('displaySpeciesId' in value) ||
      (typeof value.displaySpeciesId === 'string' && /^[a-zA-Z0-9_]{1,80}$/.test(value.displaySpeciesId)))
  );
}

export interface FestivalProgress {
  photo?: FestivalPhoto;
  songs: [number, number, number];
  watch: number;
  companions: string[];
}
export type FestivalPlay =
  | { kind: 'song'; street: Street; petUid: string; variation: number; rounds: Lamp[][] }
  | { kind: 'watch'; petUid: string; variation: number; turns: LanternMove[] };
export interface FestivalResult {
  best: number;
  stars: number;
  first: boolean;
  joined?: 'party' | 'storage';
  newPortrait: boolean;
}

export function canVisitFestival(slot: Pick<SaveSlot, 'stats' | 'badges'>) {
  return slot.stats.wildCaught > 0 || slot.badges.length > 0;
}

export function festivalProgress(slot: Pick<SaveSlot, 'flags'>): FestivalProgress {
  const empty: FestivalProgress = { songs: [0, 0, 0], watch: 0, companions: [] };
  const raw = slot.flags?.[FESTIVAL_FLAG];
  if (typeof raw !== 'string') return empty;
  try {
    const p: unknown = JSON.parse(raw);
    if (
      !p ||
      typeof p !== 'object' ||
      !('songs' in p) ||
      !Array.isArray(p.songs) ||
      p.songs.length !== 3 ||
      !p.songs.every((n) => Number.isInteger(n) && n >= 0 && n <= 3) ||
      !('watch' in p) ||
      typeof p.watch !== 'number' ||
      !Number.isInteger(p.watch) ||
      p.watch < 0 ||
      p.watch > 3 ||
      !('companions' in p) ||
      !Array.isArray(p.companions) ||
      !p.companions.every((v) => typeof v === 'string' && v.length <= 80)
    )
      return empty;
    const book: FestivalProgress = {
      songs: [p.songs[0], p.songs[1], p.songs[2]],
      watch: p.watch,
      companions: [...new Set<string>(p.companions)],
    };
    if (
      'photo' in p &&
      p.photo &&
      typeof p.photo === 'object' &&
      'pair' in p.photo &&
      'street' in p.photo &&
      isLamp(p.photo.street) &&
      Array.isArray(p.photo.pair) &&
      p.photo.pair.length === 2 &&
      isPortrait(p.photo.pair[0]) &&
      isPortrait(p.photo.pair[1])
    ) {
      book.photo = { street: p.photo.street, pair: [p.photo.pair[0], p.photo.pair[1]] };
    }
    return book;
  } catch {
    return empty;
  }
}

export function streetOpen(p: FestivalProgress, street: Street): boolean {
  return street === 0 || p.songs[street === 1 ? 0 : 1] > 0;
}

// Variations let friends play the same score. The first phrase teaches the
// timing, then each new street changes the rule instead of shrinking a timer.
export function phrase(street: Street, round: number, variation: number): Lamp[] {
  if (street === 0 && round === 0 && variation === 0) return [0, 1];
  let n = Math.imul(variation + 1, 15731) + street * 314159 + round * 829;
  const notes: Lamp[] = [];
  const count = (street === 2 ? 3 : 2) + round;
  for (let i = 0; i < count; i++) {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    let pick = Math.floor((n / 0x100000000) * 3) as Lamp;
    if (notes.length > 0 && notes[notes.length - 1] === pick) pick = ((pick + 1 + (n & 1)) % 3) as Lamp;
    notes.push(pick);
  }
  return notes;
}

export function replyTo(street: Street, notes: readonly Lamp[]): Lamp[] {
  if (street === 1) return [...notes].reverse();
  if (street === 2) return notes.map((n) => (n === 0 ? 2 : n === 2 ? 0 : 1));
  return [...notes];
}

export function isFestivalPlay(raw: unknown): raw is FestivalPlay {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('petUid' in raw) ||
    typeof raw.petUid !== 'string' ||
    !raw.petUid ||
    raw.petUid.length > 128 ||
    !('kind' in raw) ||
    !('variation' in raw) ||
    typeof raw.variation !== 'number' ||
    !Number.isInteger(raw.variation) ||
    raw.variation < 0 ||
    raw.variation > 9999
  )
    return false;
  if (raw.kind === 'song') {
    return (
      'street' in raw &&
      isLamp(raw.street) &&
      'rounds' in raw &&
      Array.isArray(raw.rounds) &&
      raw.rounds.length === CHIMES_PER_SONG &&
      raw.rounds.every((r) => Array.isArray(r) && r.length > 0 && r.length <= 48 && r.every(isLamp))
    );
  }
  return (
    raw.kind === 'watch' &&
    'turns' in raw &&
    Array.isArray(raw.turns) &&
    raw.turns.length > 0 &&
    raw.turns.length <= WATCH_LIMIT &&
    raw.turns.every((m) => Array.isArray(m) && m.length === 2 && m.every(isLamp))
  );
}

// A wrong note restarts only the current phrase. Replays are always free.
export function scoreSong(play: Extract<FestivalPlay, { kind: 'song' }>): number {
  let misses = 0;
  for (const [round, taps] of play.rounds.entries()) {
    const answer = replyTo(play.street, phrase(play.street, round, play.variation));
    let i = 0;
    for (const tap of taps) {
      if (i === answer.length) return 0;
      if (tap !== answer[i]) {
        i = 0;
        misses++;
      } else i++;
    }
    if (i !== answer.length) return 0;
  }
  return Math.max(1, 3 - misses);
}

export function scoreWatch(play: Extract<FestivalPlay, { kind: 'watch' }>): number {
  const prior: LanternMove[] = [];
  for (const move of play.turns) {
    const board = lanternWatch(play.variation, prior);
    if (board.outcome !== 'playing' || move[1] !== board.wind) return 0;
    prior.push(move);
  }
  return lanternWatch(play.variation, prior).stars;
}
