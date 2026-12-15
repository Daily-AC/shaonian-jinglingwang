// Only the destinations and the GPU prewarmer are substituted. Navigation,
// loading props and the V2 screen state all belong to the actual V2Root.
import { createElement as h } from 'react';

export const fixture = { warm:false, renders:[] };
export function OverworldV2(props) {
  fixture.renders.push(props.mapId);
  return h('section', { 'aria-label':'地图场景' }, ...['home','route11','shanbei','missing-map'].map(id =>
    h('button', {key:id, onClick:()=>props.onMapChange(id)},id)));
}
export function LoadingV2(props) {
  return h('section',{ 'aria-label':'地图加载' },
    h('img',{alt:props.statusHeading,src:props.backdropPath}),
    h('button',{onClick:props.onComplete},'进入'));
}
export const isOverworldSceneWarm=()=>fixture.warm;
export const prewarmOverworldScene=async()=>{};
export const prewarmWorldMapTextures=async()=>{};
