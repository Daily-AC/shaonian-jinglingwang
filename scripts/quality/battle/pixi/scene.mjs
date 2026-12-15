import assert from 'node:assert/strict';
import { after, afterEach } from 'node:test';
import gsap from 'gsap';
import { ColorMatrixFilter, Container, DOMAdapter, Graphics, Sprite, Texture, TextureSource } from 'pixi.js';
import { SKILLS } from '../../../../src/data/skills.ts';
import { playBattleCaptureChoreography } from '../../../../src/v2/battle/battleCapturePixi.ts';
import { playBattleAttackChoreography } from '../../../../src/v2/battle/battleVfxPixi.ts';

// Keep the real Pixi display list, filters, vector paths and GSAP interpolation.
// Node needs only a fixed font metric and stand-in texture sizes, no GPU or speaker.
const originalAdapter = DOMAdapter.get();
DOMAdapter.set({
  ...originalAdapter,
  getCanvasRenderingContext2D: () => class {},
  createCanvas: () => ({
    getContext: (kind) =>
      kind === '2d'
        ? {
            measureText: (text) => ({
              width: text.length * 42,
              actualBoundingBoxAscent: 33,
              actualBoundingBoxDescent: 9,
              actualBoundingBoxLeft: 0,
              actualBoundingBoxRight: text.length * 42,
            }),
          }
        : null,
  }),
});
const textures = new Map();
export function texture(name, width = 128, height = 160) {
  const key = [name, width, height].join('/');
  if (!textures.has(key))
    textures.set(key, new Texture({ source: new TextureSource({ width, height }), label: name }));
  return textures.get(key);
}
afterEach(() => {
  gsap.globalTimeline.clear();
  gsap.ticker.sleep();
});
after(() => {
  DOMAdapter.set(originalAdapter);
  for (const tex of textures.values()) tex.destroy(true);
});

function fighter(player, width) {
  const baseX = player ? 336 : 944,
    baseY = 486;
  const root = new Container();
  root.position.set(baseX, baseY);
  const shadow = new Graphics();
  shadow.alpha = 0.46;
  root.addChild(shadow);
  const visualWrap = new Container();
  root.addChild(visualWrap);
  const sprite = new Sprite(texture(player ? 'host' : 'guest', width, 220));
  sprite.anchor.set(0.5, 1);
  visualWrap.addChild(sprite);
  return {
    root,
    shadow,
    visualWrap,
    sprite,
    baseX,
    baseY,
    baseScaleX: 1,
    baseScaleY: 1,
    opticalX: player ? 345 : 925,
    opticalY: player ? 334 : 385,
    speciesId: player ? 'huoxintu' : 'mianmianqiu',
    assetPath: player ? 'host' : 'guest',
    flipX: !player,
  };
}

export const layers = ['cinemaLayer', 'groundVfxLayer', 'afterimageLayer', 'vfxLayer', 'popupLayer'];
const effects = [
  'fireBurst',
  'waterWave',
  'leafWhirl',
  'lightningBolt',
  'iceShards',
  'slashArc',
  'rockEruption',
  'energyFist',
  'impactCyanSplash',
  'impactGoldBoom',
  'arcaneVortex',
  'windCyclone',
  'buffPillar',
  'healPetals',
  'groundShock',
  'chargeStar',
  'sigPandaFistBlue',
  'sigSanctionSigil',
  'sigXialuluBeam',
];
const captureArt = ['beamFunnel', 'sealRing', 'starBurst', 'breakBurst', 'trailComet'];
const digits = ['minus', 'plus', ...'0123456789'];

export function scene({
  tier = 'high',
  reduced = false,
  shake = true,
  gentle = false,
  playerWidth = 178,
  enemyWidth = 312,
  missing = [],
  density,
  shiny = true,
} = {}) {
  const atlas = (names) =>
    Object.fromEntries(names.map((name) => [name, missing.includes(name) ? null : texture(name)]));
  const vfxAtlas = {
    ...atlas(effects),
    digits: atlas(digits),
    chariotFrames: Array.from({ length: 8 }, (_, i) => texture('frame' + i)),
  };
  const fighters = { player: fighter(true, playerWidth), enemy: fighter(false, enemyWidth) };
  const permanent = shiny ? new ColorMatrixFilter() : null;
  if (permanent) fighters.enemy.sprite.filters = [permanent];
  const abort = new AbortController();
  const trace = [];
  const driver = {
    timeline: null,
    skip: null,
    abort,
    trace,
    fighters,
    permanent,
    completed: false,
    error: null,
  };
  const ctx = {
    ...Object.fromEntries(layers.map((name) => [name, new Container()])),
    cameraRig: new Container(),
    cameraRoot: new Container(),
    atlas: vfxAtlas,
    vfxAtlas,
    captureAtlas: atlas(captureArt),
    quality: { tier, reducedMotionActive: reduced, particleDensity: density ?? (tier === 'low' ? 0.32 : 1) },
    shake: shake && !reduced,
    gentle,
    signal: abort.signal,
    getFighter: (side) => fighters[side],
    getPartner: () => fighters.player,
    getDefender: () => fighters.enemy,
    async loadBallTexture(path) {
      trace.push(['ball', path]);
      return texture('ball', 112, 96);
    },
    async loadHurtTexture(path) {
      return path ? texture('hurt') : null;
    },
    swapFighterToHurt(side, art, path) {
      trace.push(['hurt', side, art?.label, path]);
      if (art) fighters[side].sprite.texture = art;
    },
    onImpactApplyHp() {
      trace.push(['hp']);
    },
    onImpactHudShake(side, heavy) {
      trace.push(['shake', side, heavy]);
    },
    onTimelineReady(skip) {
      driver.skip = skip;
    },
    actionTimeline(vars) {
      driver.timeline = gsap.timeline({ ...vars, paused: true });
      // New turns must remain bounded even if an asset is missing.
      const timeline = driver.timeline;
      const add = timeline.add;
      timeline.add = function (child, at) {
        if (typeof at === 'number') assert.ok(Math.abs(at) < 16, 'action exceeded sixteen seconds');
        return add.call(this, child, at);
      };
      return driver.timeline;
    },
  };
  // Enforce a finite effect budget even if a particle or shake loop regresses.
  for (const key of layers) {
    ctx[key].on('childAdded', () => {
      assert.ok(ctx[key].children.length <= 512, 'unbounded particles in ' + key);
    });
  }
  ctx.cameraRig.position.set(640, 360);
  ctx.cameraRig.pivot.set(640, 360);
  driver.ctx = ctx;
  driver.at = (seconds) => {
    assert.ok(driver.timeline, 'expected an action timeline');
    driver.timeline.time(seconds, false);
  };
  driver.begin = async (promise) => {
    promise.then(
      () => {
        driver.completed = true;
      },
      (err) => {
        driver.error = err;
      },
    );
    await settle();
    if (driver.error) throw driver.error;
    gsap.ticker.sleep();
  };
  driver.capture = async (caught = true, shakes = 3, kind = 'ball_normal') => {
    await driver.begin(
      playBattleCaptureChoreography(ctx, {
        ballItemId: kind,
        ballAssetPath: './assets/items/' + kind + '.png',
        caught,
        shakes,
        onWelcome() {
          trace.push(['welcome']);
        },
      }),
    );
  };
  driver.attack = async (move, options = {}) => {
    const skill = typeof move === 'string' ? SKILLS[move] : move;
    assert.ok(skill, 'skill fixture must exist');
    const attackerSide = options.attackerSide ?? 'player';
    await driver.begin(
      playBattleAttackChoreography(ctx, {
        skill,
        attackerSide,
        defenderSide: attackerSide === 'player' ? 'enemy' : 'player',
        defenderHurtAssetPath: './assets/sprites/huoxintu_hurt.png',
        gentle,
        damage: 31,
        healAmount: 0,
        isCrit: false,
        defenderMaxHp: 180,
        effectivenessTag: 'normal',
        effectivenessLabel: '',
        ...options,
      }),
    );
  };
  driver.end = async () => {
    if (!driver.completed) driver.timeline?.progress(1, false);
    await settle();
    if (driver.error) throw driver.error;
    assert.equal(driver.completed, true, 'the action must unlock the next turn');
    for (const key of layers)
      assert.equal(ctx[key].children.length, 0, key + ' must release all temporary children');
  };
  return driver;
}
export async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
export function close(value, expected, tolerance = 0.0002) {
  assert.ok(
    Math.abs(value - expected) <= tolerance,
    'Expected ' + value + ' to be within ' + tolerance + ' of ' + expected,
  );
}
