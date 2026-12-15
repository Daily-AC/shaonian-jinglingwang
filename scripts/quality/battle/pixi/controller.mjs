import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import gsap from 'gsap';
import { audio } from '../../../../src/engine/audio.ts';
import { SKILLS } from '../../../../src/data/skills.ts';
import { createSpriteInstance } from '../../../../src/engine/core.ts';
import { setV2ReducedMotionPref, setV2QualityPreference } from '../../../../src/v2/runtime/qualityManager.ts';
import { resetHost } from './host.mjs';
import { settle } from './scene.mjs';

const effectsHost = new URL('../../../../src/v2/runtime/pixiApp.ts', import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (resolved.url === effectsHost)
      return { shortCircuit: true, url: new URL('./host.mjs', import.meta.url).href };
    return resolved;
  },
});
const { mountBattleStage } = await import('../../../../src/v2/battle/battleStagePixi.ts');
hook.deregister();

export const creature = (id, shiny = false) =>
  createSpriteInstance(id, 20, { crownTarget: shiny ? 5 : 3, rng: () => 0.5 });
export const attackCue = (extra = {}) => ({
  attackerSide: 'player',
  defenderSide: 'enemy',
  skill: SKILLS.zhuangji,
  damage: 23,
  defenderMaxHp: 150,
  healAmount: 0,
  isCrit: false,
  effectivenessTag: 'normal',
  effectivenessLabel: '',
  defenderHurtAssetPath: './assets/sprites/youyalu_hurt.png',
  ...extra,
});
export function host(t) {
  const server = resetHost(),
    timelines = [];
  const original = gsap.timeline.bind(gsap);
  t.mock.method(audio, 'playSfx', (id) => server.calls.push(id));
  t.mock.method(gsap, 'timeline', (options) => {
    const tl = original({ ...options, paused: true });
    timelines.push(tl);
    return tl;
  });
  const settings = { shake: true, speed: 1 };
  const options = {
    hostEl: {},
    getPlaybackSpeed: () => settings.speed,
    getScreenShake: () => settings.shake,
    bgImage: './assets/maps/map_route11.jpg',
    terrain: 'grass',
    weather: 'rain',
    player: creature('huoxintu'),
    enemy: creature('youyalu', true),
    onReady: (info) => server.order.push('ready:' + info.backend),
    onProgress: (percent) => server.order.push(percent),
    onError: (message) => server.order.push('error:' + message),
    onImpactHudShake: (side, heavy) => server.calls.push(['shake', side, heavy]),
  };
  async function mount(config = {}, { tier = 'high', reduced = false } = {}) {
    setV2QualityPreference(tier);
    setV2ReducedMotionPref(reduced ? 'on' : 'off');
    const loading = mountBattleStage({ ...options, ...config });
    await settle();
    for (const tl of timelines) if (tl.repeat() === 0) tl.progress(1, false);
    await settle();
    const ctrl = await loading;
    await settle();
    gsap.ticker.sleep();
    return ctrl;
  }
  function latest() {
    const tl = timelines.at(-1);
    assert.ok(tl);
    return tl;
  }
  return { server, timelines, mount, settings, latest, options };
}
