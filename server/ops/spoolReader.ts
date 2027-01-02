/**
 * Strictly read-only, async, bounded streaming reader for `obs-spool` player events.
 *
 * Guarantees:
 * - Zero synchronous filesystem or decompression I/O (`fsp` + `createReadStream` + `createGunzip`).
 * - Strictly read-only: never creates, modifies, rotates, or deletes any spool file.
 * - Hard budgets on file count, decompressed bytes, line count, and wall-clock duration.
 * - Periodic `setImmediate` yields so the Node event loop remains responsive for live players.
 * - Resilient to missing dirs, concurrent rotation (`ENOENT`), corrupt JSON lines, and truncated gzip.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { TELEMETRY_CODES } from '../../shared/telemetryTaxonomy.ts';

const CODE_TO_EVENT_NAME: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(TELEMETRY_CODES).map(([name, code]) => [code, name]),
);

const DEFAULT_MAX_FILES = 48;
const DEFAULT_MAX_RAW_BYTES = 24 * 1024 * 1024; // 24 MiB decompressed text budget
const DEFAULT_MAX_LINES = 250_000;
const DEFAULT_MAX_DURATION_MS = 1_500;
const DEFAULT_YIELD_EVERY_LINES = 500;
const DEFAULT_MAX_ERROR_EVENTS = 15;
const MAX_SINGLE_LINE_CHARS = 65_536;
const MAX_DISTINCT_SESSIONS = 10_000;
const MTIME_SKEW_BUFFER_MS = 60_000;
const WALL_CLOCK_MATCH_TOLERANCE_MS = 300_000;

export type SpoolTruncatedReason =
  | 'max_files'
  | 'max_bytes'
  | 'max_lines'
  | 'max_duration'
  | null;

export type SpoolDegradedReason =
  | 'no_spool_dir'
  | 'dir_missing'
  | 'dir_unreadable'
  | null;

export interface SpoolPlayerEventRecord {
  ts: number;
  createdAt: string;
  eventName: string;
  code: number;
  mapId: string | null;
  tutorialStep: number | null;
  metaJson: string | null;
  i1: number;
  i2: number;
  isError: boolean;
  fileRank: number;
  lineNo: number;
}

export interface SpoolPlayerEventsResult {
  available: boolean;
  totalEvents: number;
  distinctSessions: number;
  eventCounts: Record<string, number>;
  clientErrors: SpoolPlayerEventRecord[];
  recentEvents: SpoolPlayerEventRecord[];
  filesScanned: number;
  filesSkipped: number;
  corruptFiles: number;
  malformedLines: number;
  bytesScanned: number;
  truncated: boolean;
  truncatedReason: SpoolTruncatedReason;
  degradedReason: SpoolDegradedReason;
}

export interface ReadPlayerSpoolEventsOptions {
  spoolDir: string | null;
  userBucket: string;
  sinceMs: number;
  untilMs: number;
  limit: number;
  maxErrorEvents?: number;
  pendingText?: string;
  activeSegmentPath?: string | null;
  activeSegmentBytes?: number;
  maxFiles?: number;
  maxRawBytes?: number;
  maxLines?: number;
  maxDurationMs?: number;
  yieldEveryLines?: number;
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function cleanMapId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/[\r\n\t]+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, 40) : null;
}

function compareRecencyDesc(a: SpoolPlayerEventRecord, b: SpoolPlayerEventRecord): number {
  if (a.ts !== b.ts) return b.ts - a.ts;
  if (a.fileRank !== b.fileRank) return b.fileRank - a.fileRank;
  return b.lineNo - a.lineNo;
}

function isPlayerErrorEvent(code: number, eventName: string): boolean {
  if (eventName === 'client_error') return true;
  return code === 600 || code === 601 || code === 602 || code === 603 || code === 604;
}

function parseMatchingPlayerLine(
  line: string,
  userBucket: string,
  sinceMs: number,
  fileRank: number,
  lineNo: number,
): { status: 'matched'; record: SpoolPlayerEventRecord; sessionKey: string } | { status: 'skip' } | { status: 'malformed' } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { status: 'malformed' };
  }

  // Format 1: v2 columnar array: [ts, sidHash, userBucket, bid, tier, mob, code, flags, i1, i2, f1, ext?]
  if (Array.isArray(parsed)) {
    if (parsed.length < 11) return { status: 'malformed' };
    if (parsed[2] !== userBucket) return { status: 'skip' };
    const ts = Number(parsed[0]);
    const code = Number(parsed[6]) | 0;
    if (!Number.isFinite(ts) || ts <= 0 || code <= 0) return { status: 'malformed' };
    // Ignore server probe events
    if (code >= 700 && code < 800) return { status: 'skip' };
    if (ts < sinceMs) return { status: 'skip' };

    const eventName = CODE_TO_EVENT_NAME[code] ?? `code_${code}`;
    const i1 = Number(parsed[8]) | 0;
    const i2 = Number(parsed[9]) | 0;
    const extRaw = typeof parsed[11] === 'string' && parsed[11].length > 0 ? parsed[11] : null;

    let mapId: string | null = null;
    let tutorialStep: number | null = code === 119 ? i1 : null;
    if (extRaw) {
      try {
        const extObj = JSON.parse(extRaw) as unknown;
        if (extObj && typeof extObj === 'object' && !Array.isArray(extObj)) {
          const obj = extObj as Record<string, unknown>;
          mapId = cleanMapId(obj.mapId);
          if (tutorialStep === null && typeof obj.tutorialStep === 'number' && Number.isInteger(obj.tutorialStep)) {
            tutorialStep = obj.tutorialStep;
          }
        }
      } catch {
        // Keep raw extRaw for error summarization; mapId stays null
      }
    }

    const sessionKey = typeof parsed[1] === 'string' && parsed[1] ? parsed[1] : 'unknown';
    return {
      status: 'matched',
      sessionKey,
      record: {
        ts,
        createdAt: new Date(ts).toISOString(),
        eventName,
        code,
        mapId,
        tutorialStep,
        metaJson: extRaw,
        i1,
        i2,
        isError: isPlayerErrorEvent(code, eventName),
        fileRank,
        lineNo,
      },
    };
  }

  // Format 2: legacy object row: { t, ev, sid, u, bid, map, step, meta }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.u !== userBucket) return { status: 'skip' };
    const ts = Number(obj.t);
    const evName = typeof obj.ev === 'string' ? obj.ev.trim() : '';
    if (!Number.isFinite(ts) || ts <= 0 || !evName) return { status: 'malformed' };
    if (evName.startsWith('srv_')) return { status: 'skip' };
    if (ts < sinceMs) return { status: 'skip' };

    const code = (TELEMETRY_CODES as Record<string, number>)[evName] ?? 0;
    const mapId = cleanMapId(obj.map);
    const tutorialStep = typeof obj.step === 'number' && Number.isInteger(obj.step) ? obj.step : null;
    const metaJson = typeof obj.meta === 'string' && obj.meta.length > 0 ? obj.meta : null;
    const sessionKey = typeof obj.sid === 'string' && obj.sid ? obj.sid : 'unknown';
    return {
      status: 'matched',
      sessionKey,
      record: {
        ts,
        createdAt: new Date(ts).toISOString(),
        eventName: evName,
        code,
        mapId,
        tutorialStep,
        metaJson,
        i1: tutorialStep ?? 0,
        i2: 0,
        isError: isPlayerErrorEvent(code, evName),
        fileRank,
        lineNo,
      },
    };
  }

  return { status: 'malformed' };
}

interface CandidateFile {
  name: string;
  fullPath: string;
  isGz: boolean;
  isActive: boolean;
  mtimeMs: number;
  size: number;
}

interface ScanState {
  startMs: number;
  maxRawBytes: number;
  maxLines: number;
  maxDurationMs: number;
  yieldEveryLines: number;
  limit: number;
  maxErrorEvents: number;
  userBucket: string;
  targetNeedle: string;
  sinceMs: number;

  totalEvents: number;
  sessions: Set<string>;
  eventCounts: Map<string, number>;
  recentEvents: SpoolPlayerEventRecord[];
  clientErrors: SpoolPlayerEventRecord[];

  bytesScanned: number;
  linesScanned: number;
  linesSinceYield: number;
  malformedLines: number;
  truncated: boolean;
  truncatedReason: SpoolTruncatedReason;
}

function checkBudgetExceeded(state: ScanState): boolean {
  if (state.truncated) return true;
  if (state.bytesScanned >= state.maxRawBytes) {
    state.truncated = true;
    state.truncatedReason = 'max_bytes';
    return true;
  }
  if (state.linesScanned >= state.maxLines) {
    state.truncated = true;
    state.truncatedReason = 'max_lines';
    return true;
  }
  if (performance.now() - state.startMs >= state.maxDurationMs) {
    state.truncated = true;
    state.truncatedReason = 'max_duration';
    return true;
  }
  return false;
}

function recordMatchedEvent(state: ScanState, record: SpoolPlayerEventRecord, sessionKey: string): void {
  state.totalEvents += 1;
  if (state.sessions.size < MAX_DISTINCT_SESSIONS) {
    state.sessions.add(sessionKey);
  }
  state.eventCounts.set(record.eventName, (state.eventCounts.get(record.eventName) ?? 0) + 1);

  state.recentEvents.push(record);
  if (state.recentEvents.length >= state.limit * 2 + 16) {
    state.recentEvents.sort(compareRecencyDesc);
    state.recentEvents.length = state.limit;
  }

  if (record.isError) {
    state.clientErrors.push(record);
    if (state.clientErrors.length >= state.maxErrorEvents * 2 + 16) {
      state.clientErrors.sort(compareRecencyDesc);
      state.clientErrors.length = state.maxErrorEvents;
    }
  }
}

function processRawLine(state: ScanState, rawLine: string, fileRank: number, lineNo: number): void {
  state.linesScanned += 1;
  state.linesSinceYield += 1;
  state.bytesScanned += Buffer.byteLength(rawLine, 'utf8') + 1;

  if (!rawLine || rawLine.length > MAX_SINGLE_LINE_CHARS) {
    if (rawLine.length > MAX_SINGLE_LINE_CHARS) {
      state.malformedLines += 1;
    }
    return;
  }

  // Fast literal substring pre-filter: skips ~99.5% of lines from other players without JSON.parse.
  if (!rawLine.includes(state.targetNeedle)) {
    return;
  }

  const res = parseMatchingPlayerLine(rawLine, state.userBucket, state.sinceMs, fileRank, lineNo);
  if (res.status === 'matched') {
    recordMatchedEvent(state, res.record, res.sessionKey);
  } else if (res.status === 'malformed') {
    state.malformedLines += 1;
  }
}

async function scanSingleSpoolFile(
  file: CandidateFile,
  fileRank: number,
  state: ScanState,
  endByteInclusive?: number,
): Promise<{ corrupt: boolean; vanished: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    let corrupt = false;
    let vanished = false;
    let lineNo = 0;

    const readOpts: { highWaterMark: number; start?: number; end?: number } = {
      highWaterMark: file.isGz ? 32 * 1024 : 64 * 1024,
    };
    if (endByteInclusive !== undefined) {
      readOpts.start = 0;
      readOpts.end = endByteInclusive;
    }

    const fileStream = fs.createReadStream(file.fullPath, readOpts);
    const gunzip = file.isGz ? zlib.createGunzip({ chunkSize: 32 * 1024 }) : null;
    const inputStream: NodeJS.ReadableStream = gunzip ? fileStream.pipe(gunzip) : fileStream;
    const rl = readline.createInterface({
      input: inputStream,
      crlfDelay: Infinity,
    });

    const bytesBeforeFile = state.bytesScanned;
    let fileStreamBytes = 0;
    inputStream.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const len = typeof chunk === 'string' ? Buffer.byteLength(chunk, 'utf8') : chunk.byteLength;
      fileStreamBytes += len;
      // Guard against corrupted or newline-less compressed blobs inflating unboundedly before 'line' fires.
      if (bytesBeforeFile + fileStreamBytes > state.maxRawBytes + 64 * 1024) {
        state.bytesScanned = Math.max(state.bytesScanned, bytesBeforeFile + fileStreamBytes);
        state.truncated = true;
        state.truncatedReason = 'max_bytes';
        finish();
      }
    });

    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        rl.close();
      } catch {
        // ignore
      }
      if (gunzip && !gunzip.destroyed) {
        try {
          gunzip.destroy();
        } catch {
          // ignore
        }
      }
      if (!fileStream.destroyed) {
        try {
          fileStream.destroy();
        } catch {
          // ignore
        }
      }
      resolve({ corrupt, vanished });
    };

    fileStream.on('error', (err: NodeJS.ErrnoException) => {
      if (err?.code === 'ENOENT') {
        vanished = true;
      } else {
        corrupt = true;
      }
      finish();
    });

    if (gunzip) {
      gunzip.on('error', () => {
        corrupt = true;
        finish();
      });
    }

    rl.on('error', () => {
      corrupt = true;
      finish();
    });

    rl.on('line', (line) => {
      if (settled) return;
      lineNo += 1;
      processRawLine(state, line, fileRank, lineNo);

      if (checkBudgetExceeded(state)) {
        finish();
        return;
      }

      if (state.linesSinceYield >= state.yieldEveryLines) {
        state.linesSinceYield = 0;
        rl.pause();
        setImmediate(() => {
          if (!settled) {
            if (checkBudgetExceeded(state)) {
              finish();
            } else {
              rl.resume();
            }
          }
        });
      }
    });

    rl.on('close', () => {
      finish();
    });
  });
}

/**
 * Asynchronously scan the player's matching events from `obs-spool` (in-memory pending lines +
 * active `.ndjson` + recent rotated `.ndjson.gz`), strictly bounded and read-only.
 */
export async function readPlayerSpoolEvents(
  opts: ReadPlayerSpoolEventsOptions,
): Promise<SpoolPlayerEventsResult> {
  const maxFiles = Math.max(1, Math.floor(opts.maxFiles ?? DEFAULT_MAX_FILES));
  const maxRawBytes = Math.max(1024, Math.floor(opts.maxRawBytes ?? DEFAULT_MAX_RAW_BYTES));
  const maxLines = Math.max(1, Math.floor(opts.maxLines ?? DEFAULT_MAX_LINES));
  const maxDurationMs = Math.max(10, Math.floor(opts.maxDurationMs ?? DEFAULT_MAX_DURATION_MS));
  const yieldEveryLines = Math.max(50, Math.floor(opts.yieldEveryLines ?? DEFAULT_YIELD_EVERY_LINES));
  const limit = Math.max(1, Math.floor(opts.limit));
  const maxErrorEvents = Math.max(1, Math.floor(opts.maxErrorEvents ?? DEFAULT_MAX_ERROR_EVENTS));

  const state: ScanState = {
    startMs: performance.now(),
    maxRawBytes,
    maxLines,
    maxDurationMs,
    yieldEveryLines,
    limit,
    maxErrorEvents,
    userBucket: opts.userBucket,
    targetNeedle: JSON.stringify(opts.userBucket),
    sinceMs: opts.sinceMs,
    totalEvents: 0,
    sessions: new Set<string>(),
    eventCounts: new Map<string, number>(),
    recentEvents: [],
    clientErrors: [],
    bytesScanned: 0,
    linesScanned: 0,
    linesSinceYield: 0,
    malformedLines: 0,
    truncated: false,
    truncatedReason: null,
  };

  let filesScanned = 0;
  let filesSkipped = 0;
  let corruptFiles = 0;
  let available = false;
  let degradedReason: SpoolDegradedReason = null;
  let names: string[] | null = null;

  if (!opts.spoolDir) {
    degradedReason = 'no_spool_dir';
  } else if (opts.userBucket) {
    try {
      names = await fsp.readdir(opts.spoolDir);
      available = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      degradedReason = code === 'ENOENT' ? 'dir_missing' : 'dir_unreadable';
    }
  }

  // If the active segment rotated into its `.ndjson.gz` twin between snapshot and readdir,
  // the rotated file already includes `pendingText`; skip scanning `pendingText` to avoid double-counting.
  let pendingAlreadyRotated = false;
  if (names && opts.activeSegmentPath) {
    const activeBase = path.basename(opts.activeSegmentPath);
    const rotatedBase = activeBase.replace(/^active-/, 'spool-').replace(/\.ndjson$/, '.ndjson.gz');
    if (rotatedBase !== activeBase && !names.includes(activeBase) && names.includes(rotatedBase)) {
      pendingAlreadyRotated = true;
    }
  }

  // 1. Scan strictly read-only pending in-memory lines (newest events not yet appended to disk)
  if (!pendingAlreadyRotated && opts.pendingText && opts.pendingText.length > 0 && opts.userBucket) {
    available = true;
    const pendingLines = opts.pendingText.split('\n');
    for (let i = 0; i < pendingLines.length; i += 1) {
      const line = pendingLines[i]!;
      if (!line) continue;
      processRawLine(state, line, 1_000_000, i + 1);
      if (checkBudgetExceeded(state)) break;
      if (state.linesSinceYield >= state.yieldEveryLines) {
        state.linesSinceYield = 0;
        await yieldEventLoop();
        if (checkBudgetExceeded(state)) break;
      }
    }
  }

  if (opts.spoolDir && opts.userBucket && names && names.length > 0 && !checkBudgetExceeded(state)) {
      const realNowMs = Date.now();
      const usingWallClock = Math.abs(opts.untilMs - realNowMs) <= WALL_CLOCK_MATCH_TOLERANCE_MS;
      const resolvedActivePath = opts.activeSegmentPath ? path.resolve(opts.activeSegmentPath) : null;
      const candidates: CandidateFile[] = [];

      for (const name of names) {
        if (name.startsWith('.')) continue;
        const isGz = name.endsWith('.ndjson.gz');
        const isNdjson = !isGz && name.endsWith('.ndjson');
        if (!isGz && !isNdjson) continue;

        const fullPath = path.resolve(opts.spoolDir, name);
        let st: fs.Stats;
        try {
          st = await fsp.stat(fullPath);
        } catch {
          filesSkipped += 1;
          continue;
        }
        if (!st.isFile() || st.size <= 0) {
          filesSkipped += 1;
          continue;
        }

        // Skip rotated/old files whose mtime is strictly before the query window.
        // In fake-clock unit tests, avoid filtering freshly created files whose OS mtime is real wall clock.
        const fileLooksFreshlyWrittenAtWallClock =
          !usingWallClock && Math.abs(st.mtimeMs - realNowMs) <= MTIME_SKEW_BUFFER_MS;
        if (!fileLooksFreshlyWrittenAtWallClock && st.mtimeMs < opts.sinceMs - MTIME_SKEW_BUFFER_MS) {
          filesSkipped += 1;
          continue;
        }

        candidates.push({
          name,
          fullPath,
          isGz,
          isActive: isNdjson,
          mtimeMs: st.mtimeMs,
          size: st.size,
        });
      }

      // Scan newest active `.ndjson` first, then rotated `.ndjson.gz` newest-first.
      candidates.sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
        return b.name.localeCompare(a.name);
      });

      let fileRank = 999_999;
      for (const file of candidates) {
        if (checkBudgetExceeded(state)) break;
        if (filesScanned >= maxFiles) {
          state.truncated = true;
          state.truncatedReason = 'max_files';
          break;
        }

        // For the spooler's live active segment, cap reads at `activeSegmentBytes` captured alongside
        // `pendingText` so bytes flushed concurrently mid-scan are never double-counted.
        let endByteInclusive: number | undefined;
        if (resolvedActivePath && file.fullPath === resolvedActivePath && opts.activeSegmentBytes !== undefined) {
          const cappedBytes = Math.min(opts.activeSegmentBytes, file.size);
          if (cappedBytes <= 0) {
            filesSkipped += 1;
            continue;
          }
          endByteInclusive = cappedBytes - 1;
        }

        const outcome = await scanSingleSpoolFile(file, fileRank, state, endByteInclusive);
        fileRank -= 1;
      if (outcome.vanished) {
          filesSkipped += 1;
        } else {
          filesScanned += 1;
          if (outcome.corrupt) {
            corruptFiles += 1;
          }
        }
      }
  }

  state.recentEvents.sort(compareRecencyDesc);
  if (state.recentEvents.length > limit) {
    state.recentEvents.length = limit;
  }

  state.clientErrors.sort(compareRecencyDesc);
  if (state.clientErrors.length > maxErrorEvents) {
    state.clientErrors.length = maxErrorEvents;
  }

  const sortedCounts = [...state.eventCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20);

  return {
    available,
    totalEvents: state.totalEvents,
    distinctSessions: state.sessions.size,
    eventCounts: Object.fromEntries(sortedCounts),
    clientErrors: state.clientErrors,
    recentEvents: state.recentEvents,
    filesScanned,
    filesSkipped,
    corruptFiles,
    malformedLines: state.malformedLines,
    bytesScanned: state.bytesScanned,
    truncated: state.truncated,
    truncatedReason: state.truncatedReason,
    degradedReason,
  };
}
