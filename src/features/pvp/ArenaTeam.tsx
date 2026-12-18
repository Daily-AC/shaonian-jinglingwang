import { useState } from 'react';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import type { SaveSlot } from '../../data/types.ts';
import type { PvpFairBuildEntry } from '../../../shared/protocol.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { getSpriteAnchor } from '../../v2/runtime/spriteAnchors.ts';

function Teammate({ speciesId, shiny, name }: { speciesId: string; shiny: boolean; name: string }) {
  const [fallback, setFallback] = useState(false);
  const path = getSpriteAssetPath(speciesId, shiny && !fallback);
  const { bbox } = getSpriteAnchor(path);
  const ratio = bbox.w / bbox.h;
  // Fit the visible silhouette, not the PNG's varying transparent margins.
  return <div className="gate-pet">
    <div style={{ aspectRatio: ratio, width: `min(100%, ${ratio * 100}cqh)` }}>
      <img draggable={false} src={assetUrl(path)} alt={(shiny ? '异色' : '') + name}
        style={{
          width: 100 / bbox.w + '%', height: 100 / bbox.h + '%',
          left: -100 * bbox.x / bbox.w + '%', top: -100 * bbox.y / bbox.h + '%',
          filter: getSpriteShinyFilter(speciesId, shiny, fallback),
        }}
        onError={e => {
          if (!applyLocalAssetFallback(e.currentTarget) && shiny && !fallback) setFallback(true);
        }} />
    </div>
  </div>;
}

export function ArenaTeam({ team }: { team: PvpFairBuildEntry[] | SaveSlot['party'] }) {
  return <div className="gate-team" role="group" aria-label="当前出战队伍" data-full={team.length > 3}>
    {team.slice(0, 6).map((pet, i) => {
      const id = 'displaySpeciesId' in pet && pet.displaySpeciesId ? pet.displaySpeciesId : pet.speciesId;
      const name = 'nickname' in pet && pet.nickname ? pet.nickname : getSpecies(pet.speciesId).name;
      return <Teammate key={[id, pet.isShiny, i].join('-')} speciesId={id} shiny={!!pet.isShiny} name={name} />;
    })}
  </div>;
}
