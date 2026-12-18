import { MoveRight } from 'lucide-react';
import type { CostumeBonus, SpriteInstance } from '../../data/types.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { calcStats, isSpriteShiny } from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { V2GameButton, V2ModalFrame } from '../kit/V2SurfaceKit.tsx';
import { useSpritePortrait } from './OpticalSprite.tsx';
import './NormalEvoV2.css';

function EvolutionPortrait({ id, shiny }: { id: string; shiny: boolean }) {
  const { path, filter, onError } = useSpritePortrait(getSpriteAssetPath(id, shiny), id, shiny);
  const name = getSpecies(id).name;
  return (
    <figure className="v2-evo-portrait">
      <div>
        <img src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')} alt="" draggable={false} />
        <img src={assetUrl(path)} style={{ filter }} onError={onError} alt={name} draggable={false} />
      </div>
      <figcaption>{name}</figcaption>
    </figure>
  );
}

interface Props {
  pet: SpriteInstance;
  costumeBonus?: CostumeBonus;
  onConfirm: () => void;
  onClose: () => void;
}

export function NormalEvoV2({ pet, costumeBonus, onConfirm, onClose }: Props) {
  const nextId = getSpecies(pet.speciesId).evolvesTo;
  if (!nextId) return null;
  // Preview only. evolveSprite also changes the learned skills and PP collections.
  const before = calcStats(pet, costumeBonus);
  const after = calcStats({ ...pet, speciesId: nextId }, costumeBonus);
  const shiny = isSpriteShiny(pet);
  const stats = [
    ['体力', after.hp - before.hp], ['攻击', after.atk - before.atk],
    ['防御', after.def - before.def], ['特攻', after.spatk - before.spatk],
    ['特防', after.spdef - before.spdef], ['速度', after.spd - before.spd],
  ] as const;
  const highlights = stats.filter(([, delta]) => delta !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);

  return (
    <V2ModalFrame modalId="evolve-confirm" heading="进化之光闪耀！" width={754} height={520} onClose={onClose}>
      <div className="v2-evo-pair">
        <EvolutionPortrait id={pet.speciesId} shiny={shiny} />
        <MoveRight aria-hidden="true" size={76} strokeWidth={3.5} />
        <EvolutionPortrait id={nextId} shiny={shiny} />
      </div>
      <div className="v2-evo-deltas" aria-label="主要能力变化">
        {highlights.map(([label, delta]) => (
          <span key={label}>{label} <strong>{delta > 0 && '+'}{delta}</strong></span>
        ))}
      </div>
      <div className="v2-evo-actions">
        <V2GameButton tone="wood" onClick={onClose}>暂不进化</V2GameButton>
        <V2GameButton data-v2-evo-confirm="1" onClick={onConfirm}>确认进化</V2GameButton>
      </div>
    </V2ModalFrame>
  );
}
