// Pure rules for the street lights. Replay both players' choices in order so
// reconnecting spectators and both players always see the same board.
export type Lamp = 0 | 1 | 2;
export type LanternMove = readonly [Lamp, Lamp];

export const LAMP_NAMES = ['星灯', '叶灯', '月灯'] as const;
export const WATCH_LIMIT = 5;
export const LAMP_CAPACITY = 3;

export function isLamp(n: unknown): n is Lamp {
  return n === 0 || n === 1 || n === 2;
}

function mix(seed: number): number {
  let n = seed >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function windAt(seed: number, turn: number): Lamp {
  // The opening visits each lantern once, leaving a perfect three-turn
  // solution for every seed. The last two gusts are the recovery window.
  const roll = mix(seed);
  const start = roll % 3;
  const direction = (roll & 8) === 0 ? 1 : 2;
  if (turn < 3) return ((start + direction * turn) % 3) as Lamp;
  return (mix(seed + 39 * turn) % 3) as Lamp;
}

export function lanternWatch(seed: number, moves: readonly LanternMove[]) {
  const charge: [number, number, number] = [1, 1, 1];
  let turn = 0;
  let collisions = 0;
  let blownOut = 0;
  let outcome: 'playing' | 'won' | 'lost' = 'playing';
  for (const [left, right] of moves) {
    if (outcome !== 'playing') throw new Error('Watch already ended');
    if (!isLamp(left) || !isLamp(right)) throw new Error('Invalid lamp');
    const wind = windAt(seed, turn);
    if (left === right) collisions++;
    if (wind !== left && wind !== right && charge[wind] > 0) {
      charge[wind]--;
      blownOut++;
    }
    for (const lamp of new Set([left, right])) {
      charge[lamp] = Math.min(LAMP_CAPACITY, charge[lamp] + 1);
    }
    turn++;
    if (charge.every((n) => n === LAMP_CAPACITY)) outcome = 'won';
    else if (turn === WATCH_LIMIT) outcome = 'lost';
  }
  const stars = outcome === 'won' ? WATCH_LIMIT + 1 - turn : 0;
  return { charge, turn, wind: windAt(seed, turn), outcome, stars, collisions, blownOut };
}
