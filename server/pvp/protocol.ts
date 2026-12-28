import type { SpriteInstance } from '../../src/data/types.ts';
import type {
  PvpActionKind,
  PvpClientWsMessage,
  PvpFairBuildEntry,
  PvpMode,
  TownMirrorSparRule,
} from '../../shared/protocol.ts';
import {
  VALID_PVP_MODES,
  VALID_TOWN_MIRROR_SPAR_RULES,
  parseSlotIndex,
  sanitizeNickname,
  validateQuwanId,
} from '../../shared/protocol.ts';

const PVP_CLIENT_MESSAGE_TYPES: ReadonlySet<string> = new Set<string>([
  'pvp_queue_join',
  'pvp_queue_leave',
  'pvp_accept_bot_offer',
  'pvp_decline_bot_offer',
  'pvp_room_create',
  'pvp_room_join',
  'pvp_room_leave',
  'pvp_action',
  'pvp_reconnect',
  'pvp_mirror_spar',
]);

const VALID_ACTIONS: ReadonlySet<PvpActionKind> = new Set<PvpActionKind>([
  'skill',
  'switch',
  'forfeit',
]);

const MAX_RAW_BYTES = 32 * 1024;
const textDecoder = new TextDecoder('utf-8', { fatal: false });

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Fast discriminator for routing inbound `/ws` messages to `PvpRoomManager`. */
export function isPvpClientMessageType(type: unknown): boolean {
  return typeof type === 'string' && PVP_CLIENT_MESSAGE_TYPES.has(type);
}

/** Normalize a friend room code (`A-Z`, `2-9`, length 4..10). */
export function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 4 || cleaned.length > 10) return null;
  return cleaned;
}

function decodeRawJson(raw: string | Uint8Array | unknown): unknown {
  if (typeof raw === 'string') {
    if (raw.length > MAX_RAW_BYTES) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (raw instanceof Uint8Array) {
    if (raw.byteLength > MAX_RAW_BYTES) return null;
    try {
      return JSON.parse(textDecoder.decode(raw));
    } catch {
      return null;
    }
  }
  return raw;
}

/** Check quickly whether a raw WS frame belongs to the PVP protocol family. */
export function peekIsPvpRawMessage(raw: string | Uint8Array): boolean {
  const parsed = decodeRawJson(raw);
  return isPlainObject(parsed) && isPvpClientMessageType(parsed['type']);
}

function extractOptionalNickname(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  return sanitizeNickname(raw);
}

function parseSelection(obj: Record<string, unknown>) {
  const slot = parseSlotIndex(obj['slotIndex']);
  const version = obj['selectedVersion'];
  if (obj['slotIndex'] !== undefined && slot === null) return null;
  // Never downgrade a broken versioned request to a legacy one.
  if (version !== undefined && (
    slot === null || typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0
  )) return null;
  return {
    ...(slot !== null ? { slotIndex: slot } : {}),
    ...(version !== undefined ? { selectedVersion: version } : {}),
  };
}

/**
 * Strictly parse and validate a `PvpClientWsMessage`.
 * Roster contents (`party` / `fairBuilds`) are kept as raw arrays for `validateRoster` /
 * `validateFairBuilds` to produce detailed `PvpRosterValidationIssue[]` errors.
 */
export function parsePvpClientMessage(
  raw: string | Uint8Array | unknown,
): PvpClientWsMessage | null {
  const obj = decodeRawJson(raw);
  if (!isPlainObject(obj)) return null;

  const type = obj['type'];
  if (!isPvpClientMessageType(type)) return null;

  switch (type) {
    case 'pvp_queue_join': {
      const mode = obj['mode'];
      if (typeof mode !== 'string' || !VALID_PVP_MODES.has(mode as PvpMode)) {
        return null;
      }
      const nickname = extractOptionalNickname(obj['nickname']);
      return {
        type: 'pvp_queue_join',
        mode: mode as PvpMode,
        ...(Array.isArray(obj['party']) ? { party: obj['party'] as SpriteInstance[] } : {}),
        ...(Array.isArray(obj['fairBuilds'])
          ? { fairBuilds: obj['fairBuilds'] as PvpFairBuildEntry[] }
          : {}),
        ...(nickname ? { nickname } : {}),
      };
    }

    case 'pvp_queue_leave':
      return { type: 'pvp_queue_leave' };

    case 'pvp_accept_bot_offer':
      return { type: 'pvp_accept_bot_offer' };

    case 'pvp_decline_bot_offer':
      return { type: 'pvp_decline_bot_offer' };

    case 'pvp_room_create': {
      const mode = obj['mode'];
      if (typeof mode !== 'string' || !VALID_PVP_MODES.has(mode as PvpMode)) {
        return null;
      }
      const nickname = extractOptionalNickname(obj['nickname']);
      return {
        type: 'pvp_room_create',
        mode: mode as PvpMode,
        ...(Array.isArray(obj['party']) ? { party: obj['party'] as SpriteInstance[] } : {}),
        ...(Array.isArray(obj['fairBuilds'])
          ? { fairBuilds: obj['fairBuilds'] as PvpFairBuildEntry[] }
          : {}),
        ...(nickname ? { nickname } : {}),
      };
    }

    case 'pvp_room_join': {
      const roomCode = sanitizeRoomCode(obj['roomCode']);
      if (!roomCode) return null;
      const nickname = extractOptionalNickname(obj['nickname']);
      return {
        type: 'pvp_room_join',
        roomCode,
        ...(Array.isArray(obj['party']) ? { party: obj['party'] as SpriteInstance[] } : {}),
        ...(Array.isArray(obj['fairBuilds'])
          ? { fairBuilds: obj['fairBuilds'] as PvpFairBuildEntry[] }
          : {}),
        ...(nickname ? { nickname } : {}),
      };
    }

    case 'pvp_room_leave': {
      const roomId = obj['roomId'];
      if (typeof roomId !== 'string' || roomId.trim().length === 0 || roomId.length > 80) {
        return null;
      }
      return { type: 'pvp_room_leave', roomId: roomId.trim() };
    }

    case 'pvp_action': {
      const roomId = obj['roomId'];
      const turn = obj['turn'];
      const action = obj['action'];
      const index = obj['index'];
      if (typeof roomId !== 'string' || roomId.trim().length === 0 || roomId.length > 80) {
        return null;
      }
      if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 1 || turn > 10_000) {
        return null;
      }
      if (typeof action !== 'string' || !VALID_ACTIONS.has(action as PvpActionKind)) {
        return null;
      }
      if (typeof index !== 'number' || !Number.isInteger(index) || index < -1 || index > 20) {
        return null;
      }
      return {
        type: 'pvp_action',
        roomId: roomId.trim(),
        turn,
        action: action as PvpActionKind,
        index,
      };
    }

    case 'pvp_reconnect': {
      const roomId = obj['roomId'];
      const selection = parseSelection(obj);
      if (!selection) return null;
      if (roomId !== undefined && (typeof roomId !== 'string' || roomId.length > 80)) {
        return null;
      }
      return {
        type: 'pvp_reconnect',
        ...selection,
        ...(typeof roomId === 'string' && roomId.trim() ? { roomId: roomId.trim() } : {}),
      };
    }

    case 'pvp_mirror_spar': {
      const qidCheck = validateQuwanId(obj['targetQuwanId']);
      if (!qidCheck.ok) return null;
      const rule = obj['rule'];
      if (typeof rule !== 'string' || !VALID_TOWN_MIRROR_SPAR_RULES.has(rule as TownMirrorSparRule)) {
        return null;
      }
      const selection = parseSelection(obj);
      if (!selection) return null;
      const nickname = extractOptionalNickname(obj['nickname']);
      return {
        type: 'pvp_mirror_spar',
        targetQuwanId: qidCheck.value,
        rule: rule as TownMirrorSparRule,
        ...selection,
        ...(Array.isArray(obj['party']) ? { party: obj['party'] as SpriteInstance[] } : {}),
        ...(Array.isArray(obj['fairBuilds'])
          ? { fairBuilds: obj['fairBuilds'] as PvpFairBuildEntry[] }
          : {}),
        ...(nickname ? { nickname } : {}),
      };
    }

    default:
      return null;
  }
}
