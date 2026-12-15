// Probe the public boundary between the festival controller and its children.
// The sibling tests exercise the actual rhythm, art and room components.
import { createElement as h } from 'react';
export { TUNE_RULES } from '../../../src/features/lantern/Play.tsx';
export { BACKDROPS, CLOUD, LANTERNS, portraitOf } from '../../../src/features/lantern/FestivalArt.tsx';

export const panels = {};
function panel(id) {
  return (props) => {
    panels[id]=props;
    return h('div',{'data-panel':id},id);
  };
}
export const ReadyStreet = p => { panels.ready=p;return p.children; };
export const Friend = p => h('div',{'data-buddy':p.pet.speciesId,'data-height':p.height,
  'data-shiny':p.pet.isShiny,'data-display':p.pet.displaySpeciesId,'data-right':!!p.right});
export const Storm = p => h('div',{'data-pose':p.pose});
export const Silk=panel('silk');
export const LanternRow=panel('lamps');
export const FestivalSky=panel('sky');
export const Echo=panel('song');
export const SoloWatch=panel('solo');
export const Score=panel('score');
export const Duet=panel('room');
export const Finale=panel('film');
export const TakePhoto=panel('photo');
export const TrailBook=panel('trail');
