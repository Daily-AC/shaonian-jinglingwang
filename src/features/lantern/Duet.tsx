import React, { useEffect, useState } from 'react';
import { Copy, Users } from 'lucide-react';
import type { Lamp } from '../../../shared/lanternGame.ts';
import { lanternWatch } from '../../../shared/lanternGame.ts';
import type { LanternRoom } from '../../../shared/lanternRoom.ts';
import type { Street, FestivalPhoto } from '../../../shared/festival.ts';
import { getSpecies } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import { setFestivalPhoto, type AuthoritativeActionBridge, type ApiError } from '../../engine/api.ts';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import { useLanternRoom } from './useLanternRoom.ts';
import { WatchBoard } from './Play.tsx';
import { TakePhoto } from './Postcard.tsx';
import { Friend, Storm, type Portrait } from './FestivalArt.tsx';
import { Stars } from './Stars.tsx';

interface Props {
  slotIndex: 0 | 1 | 2;
  version?: number;
  photo?: FestivalPhoto;
  bridge: AuthoritativeActionBridge;
  onPhotoPending: (pending: boolean) => void;
  onSessionError: (error: ApiError) => void;
  uid: string;
  companion: Portrait;
  street: Street;
  back: () => void;
  sound: (n: Lamp) => void;
  selectPet: () => void;
}

function PairStage({
  room,
  companion,
  selectPet,
}: {
  room: LanternRoom | null;
  companion: Portrait;
  selectPet: () => void;
}) {
  const me = room?.members[room.side] ?? companion;
  const partner = room?.members[room.side === 1 ? 0 : 1];
  return (
    <>
      <div className="lf-actor lf-player">
        <Friend pet={me} height={163} />
        {room ? (
          <b>你 · {getSpecies(me.speciesId).name}</b>
        ) : (
          <button className="lf-label" onClick={selectPet}>
            换搭档
          </button>
        )}
      </div>
      <div className="lf-actor lf-visitor">
        {partner ? (
          <>
            <Friend pet={partner} height={163} right />
            <b>同伴 · {getSpecies(partner.speciesId).name}</b>
          </>
        ) : (
          <Storm />
        )}
      </div>
    </>
  );
}

export function Duet({
  slotIndex,
  version,
  bridge,
  onPhotoPending,
  photo,
  onSessionError,
  uid,
  companion,
  street,
  back,
  sound,
  selectPet,
}: Props) {
  const { room, busy, error, create, join, choose, leave, rematch } = useLanternRoom({
    slotIndex,
    version,
    enabled: true,
    onSessionError,
  });
  const [code, setCode] = useState('');
  const { busy: hanging, runLocked } = useV2ActionLock();
  const [copyStatus, setCopyStatus] = useState<{ gameId: string; message: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const waiting = room?.phase === 'waiting';
  const playing = room?.phase === 'playing';
  const won = room?.phase === 'won';
  const done = won || room?.phase === 'lost';
  const mine = room?.pending[room.side] ?? null;
  const theirs = room?.pending[room.side === 0 ? 1 : 0] ?? null;
  const rematched = room?.rematchReady?.[room.side];
  const hung =
    photo &&
    photo.street === street &&
    room?.members.every((p, i) => {
      const q = photo.pair[i];
      return (
        p &&
        p.speciesId === q.speciesId &&
        p.displaySpeciesId === q.displaySpeciesId &&
        p.isShiny === q.isShiny
      );
    });
  const pin = (gameId: string) => runLocked(async () => {
    onPhotoPending(true);
    try {
      const saved = await bridge.run((slot) =>
        setFestivalPhoto(slot, { action: 'hang', gameId, street }),
      );
      if (saved?.result.hung) audio.playSfx('badge');
    } finally {
      onPhotoPending(false);
    }
  });
  useEffect(() => {
    if (leaving && !busy) {
      setLeaving(false);
      if (!room) back();
    }
  }, [leaving, busy, room, back]);
  useEffect(() => {
    if (won) audio.playSfx('victoryFanfare');
  }, [won]);
  const exit = () => {
    if (!room) {
      back();
      return;
    }
    setLeaving(true);
    void leave();
  };
  const copy = async ({ code, gameId }: LanternRoom) => {
    // A clipboard request can finish after the host has opened another room.
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus({ gameId, message: '房号已复制' });
    } catch {
      setCopyStatus({ gameId, message: '记下这六位数字吧' });
    }
  };
  return (
    <>
      <PairStage room={room} companion={companion} selectPet={selectPet} />
      {error && (
        <div className="lf-sync-hint" role="alert">
          {error}
        </div>
      )}
      {!room && (
        <div className="lf-panel lf-duet">
          <h2>两个人，一起守灯</h2>
          <p>五回合内点满三盏灯。一个人守起风的灯，另一个人补亮别的灯。同点一盏只算一次。</p>
          <button className="lf-action" disabled={busy} onClick={() => void create(uid)}>
            <Users />
            开房间
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && code.length === 6) void join(code, uid);
            }}
          >
            <input
              value={code}
              maxLength={6}
              inputMode="numeric"
              autoComplete="off"
              placeholder="输入六位房号"
              aria-label="六位房号"
              onChange={(e) => setCode(e.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 6))}
            />
            <button className="lf-action lf-secondary" disabled={busy || code.length !== 6}>
              加入
            </button>
          </form>
          <button className="lf-plain" onClick={exit}>
            回街口
          </button>
        </div>
      )}
      {room && waiting && (
        <div className="lf-panel lf-duet">
          <h2>把房号告诉搭档</h2>
          <strong className="lf-code" data-room-code>
            {room.code}
          </strong>
          <p>让朋友打开「春雷灯会」里的「双人守灯」，输入房号。十分钟没动静，房间就会散场。</p>
          <div className="lf-actions">
            <button className="lf-action lf-secondary" disabled={busy} onClick={exit}>
              离开房间
            </button>
            <button className="lf-action" onClick={() => void copy(room)}>
              <Copy />
              {copyStatus?.gameId === room.gameId ? copyStatus.message : '复制房号'}
            </button>
          </div>
        </div>
      )}
      {room && playing && (
        <WatchBoard
          seed={room.seed}
          moves={room.moves}
          key={room.gameId}
          mine={mine}
          theirs={theirs}
          busy={busy}
          pair
          onTap={(i) => {
            sound(i);
            void choose(i);
          }}
          extra={
            <button className="lf-link" onClick={exit} disabled={busy}>
              离开房间
            </button>
          }
        />
      )}
      {room && done && (
        <div className="lf-panel lf-duet" data-duet-result={room.phase}>
          <h2>{won ? '整条街都亮啦！' : '风又吹来了'}</h2>
          {won && <Stars count={lanternWatch(room.seed, room.moves).stars} />}
          <p>
            {room.peerLeft
              ? '搭档已经先回去了。'
              : rematched
                ? '等搭档也准备好，就能再守一轮。'
                : room.rematchReady?.[room.side === 0 ? 1 : 0]
                  ? '搭档想再来一局！'
                  : won
                    ? '挂好最后一盏灯，和搭档一起留个影吧。'
                    : '分开点，照顾好起风的那一盏。'}
          </p>
          <div className="lf-actions">
            {won && room.members[1] && (
              <TakePhoto street={street} pair={[room.members[0], room.members[1]]} caption="双人守灯" />
            )}
            {!room.peerLeft && (
              <button
                className="lf-action"
                disabled={hanging || busy || rematched}
                onClick={() => void rematch()}
              >
                {rematched ? '已准备' : '再来一局'}
              </button>
            )}
          </div>
          <div className="lf-actions">
            {won && (
              <button
                data-hang-photo
                className="lf-plain"
                onClick={() => void pin(room.gameId)}
                disabled={hanging || busy || !!hung}
              >
                {hung ? '已挂在小屋' : hanging ? '正在挂好…' : photo ? '替换小屋合照' : '挂到小屋'}
              </button>
            )}
            <button className="lf-plain" onClick={exit} disabled={busy || hanging}>
              离开房间
            </button>
          </div>
        </div>
      )}
      {room?.phase === 'left' && (
        <div className="lf-panel lf-duet">
          <h2>搭档已经离开</h2>
          <p>可以回去找另一位朋友，也能和自己的伙伴一起守灯。</p>
          <button className="lf-action" onClick={exit} disabled={busy}>
            回街口
          </button>
        </div>
      )}
    </>
  );
}
