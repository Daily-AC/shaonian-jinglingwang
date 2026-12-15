// A partial catalog as seen before optional art, map metadata and evolution
// levels load. No production export is modified in place.
const basic = { types: ['草'], starTier: { label: '试炼' }, obtainTip: '测试' };
export const ALL_SPECIES = [
  { ...basic, id: 'starling', name: '小星', dexId: 3, evolvesTo: 'star' },
  { ...basic, id: 'star', name: '星', dexId: 5 },
  { ...basic, id: 'starlight', name: '星光', dexId: 1, shinyNote: '试色', isLegendary: true, isMega: true },
  { ...basic, id: 'fallback', name: '流星', dexId: 4, megaTo: 'existing' },
];
export const SPECIES = Object.fromEntries(ALL_SPECIES.map(s => [s.id, s]));
export const MAPS = {
  island: {
    name: '岛屿',
    wildSpawns: [{ speciesId: 'star' }, { speciesId: 'star' }],
    displaySprites: [{ speciesId: 'starling' }],
  },
  village: { name: '村庄', wildSpawns: [] },
};
export const V3_BONUS_SHINY_PATCH = { star: true };
export const V3_V2_MEGA_LINK_PATCH = {
  star: { megaTo: 'starlight' },
  unlisted: { megaTo: 'missing' },
  starling: { megaTo: 'existing' },
};
export const V3_ROUTE_ENCOUNTER_POOLS = {
  island: ['star', 'starling'], unlisted: ['star'], manor_summon_lv1: ['star'],
  manor_summon_lv2: ['star'], manor_summon_lv3: ['star'], manor_summon_legend: ['star'],
};
