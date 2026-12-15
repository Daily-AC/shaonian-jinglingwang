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
  opts.onBackendReady('canvas');
  if (state.delay) await state.delay;
  return {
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
