import * as island from '../../../src/data/world.ts';

// A partial catalogue during an update: one visible landmark still has no map
// data, the gym is associated with its town and a newcomer has no pin preset.
const annex = {
  ...island.MAPS.manor, id:'annex', name:'临时营地', showOnWorldMap:true,
  worldMapCategory:'unknown', worldMapPos:{x:52,y:55},
  displaySprites:[{speciesId:'huoxintu',level:5}, {speciesId:'huoxintu',level:6}],
  wildSpawns:['huoxintu','bobo'].map(speciesId=>({speciesId,minLevel:7,maxLevel:7})),
  npcs:[{bossSpeciesId:'bobo'}, {bossSpeciesId:'kelebing'}, {bossSpeciesId:'huobaotu',bossLevel:12}],
};
export const MAPS = { ...island.MAPS, annex, shenshou:{...island.MAPS.shenshou,wildSpawns:[]} };
delete MAPS.route11;
export const ALL_MAPS = [...island.ALL_MAPS, annex];
export const ALL_GYMS = island.ALL_GYMS.map(g => g.id === 'gym_victory' ? { ...g, mapId:'shanbei' } : g);
