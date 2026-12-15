// Public child component props are the seams for the shell tests.
// Keep routing, account checks, save coordination and keyboard handling real.
import { createElement as h } from 'react';

export const child = {};
export const resources = { hold: null };
function scene(name) {
  return props => {
    child[name]=props;
    return h('div',{'data-child':name},name);
  };
}
export const SplashScreen=scene('splash');
export const LoginScreen=scene('login');
export const ServerSelectScreen=scene('server');
export const LoadingBarOverlay=scene('loading');
export const MegaEvoCinema=scene('mega');
export const StarterSelectScreen=scene('starter');
export const PrologueCinema=scene('prologue');
export const HomeHud=scene('home');
export const UpdatesModal=scene('updates');
export const WorldStage=scene('world');
export const AssetLoadingScreen=scene('resources');
export const MobilePortraitBar=scene('rotate');
export const Festival=scene('festival');
export const HomePhoto=scene('photo');
export const BattleStage=scene('classic');
export const BattleV2Adapter=scene('battle');
export const warmWorldImageCache=async()=>{};
export const getMapAssetPaths=()=>[];
export const startIdleMultiplayerWarmup=()=>()=>{};
export const loadAssetManifest=async()=>({});
export const isPackMarkedReady=()=>false;
export async function preloadAssets({pack}){
  if(resources.hold)await resources.hold;
  return {active:false,pack,totalFiles:2,doneFiles:2,cachedHits:2,failedFiles:0,
    networkBytes:0,downloadedBytes:2,totalBytes:2,percent:100,failedPaths:[]};
}

export { getAssetCacheSignal } from '../../../src/engine/assetPreloader.ts';
