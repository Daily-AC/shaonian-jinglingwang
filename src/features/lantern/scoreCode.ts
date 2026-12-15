import { isLamp, type Lamp } from '../../../shared/lanternGame.ts';

export const MIN_BEATS = 3;
export const MAX_BEATS = 12;

// 797,148 possible phrases. Bijective base three preserves repeated leading
// star lamps without carrying a separate length. Four base-32 digits suffice.
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Multiply by x modulo x^5 + x^2 + 1. A single mistyped symbol or a swap
// of two adjacent, distinct symbols changes this check digit.
function checkDigit(notes: string): string {
  let n = 11;
  for (const c of notes) {
    n ^= SYMBOLS.indexOf(c);
    n = (n << 1) ^ (n & 16 ? 0x25 : 0);
  }
  return SYMBOLS[n];
}

export function encodeScore(notes: readonly Lamp[]): string {
  if (notes.length < MIN_BEATS || notes.length > MAX_BEATS) {
    throw new RangeError('Invalid chime phrase');
  }
  let n = 0;
  for (const tone of notes) {
    if (!isLamp(tone)) throw new RangeError('Invalid chime note');
    n = n * 3 + tone + 1;
  }
  let body = '';
  for (const shift of [15, 10, 5, 0]) body += SYMBOLS[(n >> shift) & 31];
  return 'FL-' + body + checkDigit(body);
}

export function decodeScore(input: string): Lamp[] | null {
  if (input.length > 24) return null;
  const match = /^FL-?([A-HJ-NP-Z2-9]{4})([A-HJ-NP-Z2-9])$/.exec(
    input.trim().normalize('NFKC').toUpperCase(),
  );
  if (!match || match[2] !== checkDigit(match[1])) return null;
  let n = 0;
  for (const c of match[1]) n = n * 32 + SYMBOLS.indexOf(c);
  const reversed: Lamp[] = [];
  while (n > 0) {
    n--;
    reversed.push((n % 3) as Lamp);
    n = Math.floor(n / 3);
  }
  if (reversed.length < MIN_BEATS || reversed.length > MAX_BEATS) return null;
  return reversed.reverse();
}
