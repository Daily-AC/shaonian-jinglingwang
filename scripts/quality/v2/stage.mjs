import { ApiError } from '../../../src/engine/api.ts';
export const isApiError = error => error instanceof ApiError;
export const state = {};
export function resetStage() {
  Object.assign(state, { stages: [], destroyed: 0, motion: [], selected: [], sparkles: [],
    requests: [], quality: { reducedMotionActive:false }, changed: null, delay:null, reply: null, callbacks: {} });
}
export const getV2QualityState = () => state.quality;
export function subscribeV2Quality(fn) {
  state.changed = fn;
  return () => { state.changed = null; };
}
export async function mountOnboardingHallPixi(opts) {
  state.stages.push(opts);
  opts.onBackendReady?.('canvas');
  if (state.delay) await state.delay;
  return {
    backend: 'canvas',
    destroy() { state.destroyed++; },
    setQuality(q) { state.motion.push(q); },
    setSpotlightSlot(i) { state.selected.push(i); },
    sparkleAtPedestal(i) { state.sparkles.push(i); },
  };
}
const call = (kind, ...args) => {
  state.requests.push([kind, ...args]);
  return state.reply(kind, ...args);
};
export const loginAccount = request => call('login', request);
export const registerAccount = request => call('register', request);
export const deleteSaveSlot = (index, slot) => call('delete', index, slot);
export const fetchChannelStats = () => call('stats');

export async function mountLoadingPixiStage(opts) {
  state.stages.push(opts);
  if (state.delay) await state.delay;
  opts.onBackendReady?.('webgl');
  return {
    backend: 'webgl',
    destroy() { state.destroyed++; },
    setProgress(...values) { state.motion.push(values); },
    setQuality(q) { state.quality=q; },
    triggerCompanionCheer() { state.cheers = (state.cheers ?? 0) + 1; },
    reset() { state.restarts = (state.restarts ?? 0) + 1; },
  };
}
export function preloadAssets(options) {
  const pending=Promise.withResolvers();
  state.requests.push({ ...options, ...pending });
  return pending.promise;
}

export function getPwaInstallState(){return state.install;}
export async function triggerNativeInstallPrompt(){state.requests.push('prompt');return state.decision;}
export function createV2Timeline(){
  const clip={fromTo(...args){state.motion.push(args);},kill(){state.killed++;}};
  return clip;
}
export function mountSplashLiveFx(...layers){
  state.stages.push(layers);
  return {
    setQuality(q){state.quality=q;},setOrbHovered(value){state.selected.push(value);},
    triggerBurst(){state.sparkles.push(1);},destroy(){state.destroyed++;},
  };
}

export const STARTER_PEDESTAL_ANCHORS = {
  huoxintu:{x:299,y:519},boboxiong:{x:641,y:521},youyalu:{x:981,y:519},
};
export async function mountProloguePixi(opts){
  state.stages.push(opts);
  if(state.delay)await state.delay;
  opts.onBackendReady?.('webgl');
  return {
    backend: 'webgl',
    destroy(){state.destroyed++;},
    setQuality(q){state.motion.push(q);},
    setAct(i){state.selected.push(i);},
    setActiveStarter(id){state.selected.push(id);},
    pulseEvoSwitch(id){state.sparkles.push(id);},
    async playPactCelebration(id){state.requests.push(id);await state.celebration;},
  };
}
export const mountStarterCeremonyPixi=mountProloguePixi;
