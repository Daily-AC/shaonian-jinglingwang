import { useLayoutEffect, useRef, useState } from 'react';
import type { Lamp } from '../../../shared/lanternGame.ts';
import type { LanternCommand, LanternRoom } from '../../../shared/lanternRoom.ts';
import { ApiError, isApiError, requestLanternRoom } from '../../engine/api.ts';

interface Options {
  slotIndex: 0 | 1 | 2;
  version: number | undefined;
  enabled: boolean;
  onSessionError: (error: ApiError) => void;
}

interface State {
  room: LanternRoom | null;
  busy: boolean;
  error: string | null;
}

const EMPTY: State = { room: null, busy: false, error: null };
const requestId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );

export function useLanternRoom({ slotIndex, version, enabled, onSessionError }: Options) {
  const reportSession = useRef(onSessionError);
  reportSession.current = onSessionError;
  // The selected version is already attached by requestSlotEffect. New autosaves
  // must not tear down the room while the same character is playing.
  const active = enabled && Number.isSafeInteger(version) && (version ?? 0) > 0;
  const [state, setState] = useState<State>(EMPTY);
  const invoke = useRef<(cmd: LanternCommand) => Promise<void>>(async () => {});

  // Reset synchronously when the parent switches or leaves the active trainer.
  useLayoutEffect(() => {
    if (!active) {
      setState(EMPTY);
      return;
    }
    let disposed = false;
    let room: LanternRoom | null = null;
    let controller: AbortController | undefined;
    let changing = false;
    let timer: number | undefined;
    let failures = 0;
    let retryAfter = 0;
    let firstRead = true;

    const refresh = () => {
      if (!document.hidden && !disposed && Date.now() >= retryAfter) void run({ action: 'sync' });
    };

    const run = async (cmd: LanternCommand) => {
      const poll = cmd.action === 'sync';
      if (disposed || changing || (poll && controller)) return;
      window.clearTimeout(timer);
      // A player action supersedes a read, never the other way round.
      controller?.abort();
      const job = new AbortController();
      controller = job;
      changing = !poll;
      const timeout = window.setTimeout(() => job.abort(), 10_000);
      if (!poll || firstRead) setState({ room, busy: true, error: null });
      firstRead = false;
      let retry = false;
      try {
        const result = await requestLanternRoom(slotIndex, cmd, job.signal);
        if (disposed || job !== controller) return;
        if (result?.ok !== true || result.room === undefined) {
          throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: '灯阵暂时没亮，正在重连。' });
        }
        const disappeared = room && !result.room && poll;
        const changed = JSON.stringify(room) !== JSON.stringify(result.room);
        if (changed) room = result.room;
        if (changed || failures || !poll || !room) {
          setState({ room, busy: false, error: disappeared ? '房间已结束，可以重新开一局。' : null });
        }
        failures = 0;
        retryAfter = 0;
      } catch (error) {
        if (disposed || job !== controller) return;
        if (!isApiError(error)) {
          setState({ room, busy: false, error: '灯光闪了一下，稍后再试吧。' });
          return;
        }
        if (error.status === 401 || error.status === 412) {
          disposed = true;
          setState({ room: null, busy: true, error: error.message });
          reportSession.current(error);
          return;
        }
        retry =
          error.status === 0 ||
          error.status >= 500 ||
          error.code === 'LANTERN_CHANGED' ||
          error.code === 'ALREADY_SEATED';
        if (error.status === 429) {
          retryAfter = Date.now() + (error.retryAfterSec ?? 5) * 1000;
          retry = poll;
        }
        if (retry) failures++;
        setState({ room, busy: false, error: error.message });
      } finally {
        window.clearTimeout(timeout);
        if (!disposed && job === controller) {
          controller = undefined;
          changing = false;
          if (retry || (room && room.phase !== 'left' && !room.peerLeft)) {
            const delay = retry
              ? Math.min(10_000, 800 * 2 ** failures)
              : room?.phase === 'playing'
                ? 1000
                : 1700;
            timer = window.setTimeout(refresh, Math.max(delay, retryAfter - Date.now()));
          }
        }
      }
    };

    invoke.current = run;
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    void run({ action: 'sync' });
    return () => {
      disposed = true;
      invoke.current = async () => {};
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [active, slotIndex]);

  const room = active ? state.room : null;
  return {
    room,
    busy: active && state.busy,
    error: active ? state.error : enabled ? '训练师进度还没准备好，稍后再试吧。' : null,
    create: (uid: string) => invoke.current({ action: 'create', uid, requestId: requestId() }),
    join: (code: string, uid: string) =>
      invoke.current({ action: 'join', code: code.trim(), uid, requestId: requestId() }),
    choose: (lamp: Lamp) =>
      room?.phase === 'playing' && room.pending[room.side] === null
        ? invoke.current({ action: 'choose', gameId: room.gameId, turn: room.moves.length, lamp })
        : Promise.resolve(),
    rematch: () =>
      room &&
      !room.peerLeft &&
      (room.phase === 'won' || room.phase === 'lost') &&
      !room.rematchReady[room.side]
        ? invoke.current({ action: 'rematch', gameId: room.gameId })
        : Promise.resolve(),
    leave: () => (room ? invoke.current({ action: 'leave', gameId: room.gameId }) : Promise.resolve()),
  };
}
