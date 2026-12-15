// Exercise the optional catalogue fields independently of the current complete
// table. No network is used. Existing entries keep their canonical IDs/prices.
import { ALL_ITEMS as current } from '../../../src/data/world.ts';
export { COSTUMES_BY_ID, HONOR_VIP_TIERS } from '../../../src/data/world.ts';
export const ALL_ITEMS = current.map(item => {
  const {sellPrice, iconPath, bagCategory, stackCap, shortEffect, ...legacy}=item;
  if (item.id==='donut_large') delete legacy.expAmount;
  return legacy;
});
ALL_ITEMS.push({id:'legacy_token',category:'special',name:'纪念章',shortEffect:'旧物',pricePearls:0,stackLimit:8},
  {id:'gift_box',category:'special',name:'礼袋',pricePearls:0,stackLimit:8});
export const ITEMS=Object.fromEntries(ALL_ITEMS.filter(i=>i.id!=='gift_box').map(i=>[i.id,i]));
