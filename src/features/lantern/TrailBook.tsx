import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { STREET_NAMES, STREETS, type FestivalProgress, type Street } from '../../../shared/festival.ts';
import { getSpecies } from '../../data/sprites.ts';
import { MAPS } from '../../data/world.ts';
import type { SaveSlot } from '../../data/types.ts';
import { Friend } from './FestivalArt.tsx';
import { hasBall, TRAILS, type Invitation } from './trail.ts';

interface Props {
  save: SaveSlot;
  street: Street;
  progress: FestivalProgress;
  canTravel: boolean;
  onMeet: (invite: Invitation) => void;
  back: () => void;
}

export function TrailBook({ save, street, progress, canTravel, onMeet, back }: Props) {
  const [page, setPage] = useState<Street>(progress.songs[street] ? street : 0);
  const candidates = TRAILS.filter((x) => x.street === page);
  const [pick, setPick] = useState<string>('');
  const owns = (x: Invitation) => save.caughtSpecies.includes(x.speciesId);
  const invite =
    candidates.find((x) => x.speciesId === pick) ?? candidates.find((x) => !owns(x)) ?? candidates[0];
  const who = getSpecies(invite.speciesId).name;
  const missing = TRAILS.filter((x) => !owns(x)).length;
  const lock = !progress.songs[page]
    ? '先点亮' + STREET_NAMES[page] + '，它们就会来。'
    : !canTravel && save.mapId !== invite.map
      ? '到' + MAPS[invite.map].name + '再来，或先获得胜利勋章。'
      : save.stamina < 4
        ? '还差一点行动力，去庄园玩一局排排看吧。'
        : !hasBall(save)
          ? '带上精灵球再出门吧。'
          : !save.party.some((p) => p.hp > 0)
            ? '先到治疗仪给伙伴恢复体力吧。'
            : null;
  return (
    <div className="lf-panel lf-book lf-trail">
      <h2>灯下寻伴</h2>
      <p>
        {missing
          ? '每点亮一条街，都有新朋友来赴约。还差 ' + missing + ' 种。'
          : '十三位伙伴都见过啦！还能再去赴约。'}
      </p>
      <div className="lf-trail-tabs">
        {STREETS.map((i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === page}
            onClick={() => {
              setPage(i);
              setPick('');
            }}
          >
            {STREET_NAMES[i]}　{TRAILS.filter((x) => x.street === i && owns(x)).length}/
            {TRAILS.filter((x) => x.street === i).length}
          </button>
        ))}
      </div>
      <div className="lf-trail-pets">
        {candidates.map((p) => (
          <button
            key={p.speciesId}
            type="button"
            aria-pressed={invite === p}
            data-invite={p.speciesId}
            onClick={() => setPick(p.speciesId)}
          >
            <Friend pet={{ speciesId: p.speciesId, isShiny: false }} height={87} />
            <b>{getSpecies(p.speciesId).name}</b>
            {owns(p) && <Check aria-label="已收服" />}
          </button>
        ))}
      </div>
      <div className="lf-trail-info">
        <b>
          {MAPS[invite.map].name}　{who} Lv.{invite.level}
        </b>
        <p>{lock || invite.clue}</p>
      </div>
      <div className="lf-actions">
        <button className="lf-action lf-secondary" onClick={back}>
          <ChevronLeft />
          回街口
        </button>
        <button className="lf-action" disabled={!!lock} data-accept-invite onClick={() => onMeet(invite)}>
          去赴约
          <ChevronRight />
        </button>
      </div>
      <span>赴约不收费。找到挂小灯笼的伙伴，开战消耗 4 点行动力，记得留手。</span>
    </div>
  );
}
