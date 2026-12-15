import assert from 'node:assert/strict';
import { act, clock, key, mount, one } from '../dom.mjs';
import { drawingSurface } from '../canvas.mjs';
import { createRef } from 'react';
import { MAPS } from '../../../src/data/world.ts';
import { audio } from '../../../src/engine/audio.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { setPerfPreference } from '../../../src/engine/perfProfile.ts';
import { WorldStage } from '../../../src/components/WorldStage.tsx';

export const lantern = './assets/sprites/festival-lanterns.webp';
export const cloud = './assets/sprites/festival-cloud.webp';
export const scale = 720 / 560;
export const round = n => Math.round(n * 1000) / 1000;
export const point = ({ x, y }) => [round(x), round(y)];

export function world(t, {
  map = MAPS.route11, at = map.spawnPoint, starter = 'huoxintu', hold = [],
  roll = 0.5, tier = 'ultra', settings = {},
} = {}) {
  const state = { x: at.x, y: at.y };
  const save = {
    ...createFreshSave(0, '小星', 'F', '本机', starter), mapId: map.id, pos: state,
  };
  const raf = new Map();
  const requests = new Map();
  const surface = drawingSurface();
  const events = { encounters: [], portals: [], npcs: [], toasts: [], positions: [], pets: [], sounds: [], invitations: 0 };
  const original = {
    Image: globalThis.Image, media: window.matchMedia, ambient: window.__SNJLW_AMBIENT__,
  };
  let next = 0, now = 4000, reduced = false, random = roll;
  clock(t);
  t.after(() => {
    globalThis.Image = original.Image;
    window.matchMedia = original.media;
    window.__SNJLW_AMBIENT__ = original.ambient;
    setPerfPreference('auto');
  });
  globalThis.Image = class {
    naturalWidth = 480;
    naturalHeight = 160;
    complete = false;
    dataset = {};
    set src(path) {
      this.url = path;
      requests.set(path, this);
      if (path === cloud) this.naturalWidth = this.naturalHeight = 448;
      if (!hold.includes(path)) this.ready();
    }
    get src() { return this.url; }
    getAttribute(name) { return name === 'src' ? this.url : null; }
    ready() {
      this.complete = true;
      this.onload?.();
    }
  };
  window.matchMedia = query => ({
    get matches() { return reduced && query === '(prefers-reduced-motion: reduce)'; },
  });
  t.mock.method(window, 'requestAnimationFrame', cb => { raf.set(++next, cb); return next; });
  t.mock.method(window, 'cancelAnimationFrame', id => raf.delete(id));
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Math, 'random', () => typeof random === 'number' ? random : random());
  t.mock.method(audio, 'playSfx', name => events.sounds.push(name));
  for (const method of ['clip','rect','setLineDash','setTransform']) {
    Object.defineProperty(surface.ctx, method, {
      value: (...args) => surface.trace.push([method, ...args]),
    });
  }
  Object.defineProperty(surface.ctx, 'measureText', {
    value: text => ({ width: Array.from(text).length * 13 }),
  });
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', kind => {
    assert.equal(kind, '2d');
    return surface.ctx;
  });
  setPerfPreference(tier);
  const handleRef = createRef();
  const change = mount(WorldStage, {
    map, save, handleRef, hideMode: 0, activeQuest: null, tutorialStep: 2,
    onEngageWild: item => events.encounters.push(item),
    onPositionChange: item => events.positions.push(item),
    onInvitationSettled: () => ++events.invitations,
    onToast: text => events.toasts.push(text),
    onPortal: entry => events.portals.push(entry),
    onTalkNpc: entry => events.npcs.push(entry),
    onPetFollower: name => events.pets.push(name),
    ...settings,
  });
  const canvas = one('canvas[aria-label*="探索场景"]');
  t.mock.method(canvas, 'getBoundingClientRect', () => ({ left: 0, top: 0, width: 960, height: 560 }));
  const fire = (type, x, y) => act(() => canvas.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
  ));
  const tick = (steps = 1, ms = 50) => {
    for (let i = 0; i < steps; ++i) {
      assert.equal(raf.size, 1, 'one animation loop owns the world');
      const [id, draw] = raf.entries().next().value;
      raf.delete(id);
      surface.reset();
      now += ms;
      act(() => { t.mock.timers.tick(ms); draw(now); });
    }
  };
  const labels = () => surface.calls('fillText');
  const wilds = () => labels().filter(([label]) => / Lv\.\d+$/.test(label)).map(([name, x, y]) => ({
    name, x: x * 0.75, y: y / scale - 14,
  }));
  const art = path => surface.calls('drawImage').filter(([src]) => src === path);
  return {
    save, change, surface, requests, events, tick, labels, wilds, art, canvas, raf,
    api: handleRef.current,
    until(test, frames = 90) {
      for (let i = 0; i < frames && !test(); ++i) tick();
      assert.ok(test(), 'condition not reached in bounded world frames');
    },
    hover: (x, y) => fire('mousemove', x, y),
    tap: (x, y) => fire('click', x, y),
    hit: body => fire('click', body.x, body.y - 36),
    down: value => key(value),
    up: value => act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: value, bubbles: true }))),
    setReduced: value => { reduced = value; },
    setRandom: value => { random = value; },
  };
}
