import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../../../src/engine/audio.ts';
import { silentMedia, settle } from './silent-media.mjs';

function close(value, expected) {
  assert.ok(Math.abs(value - expected) < 1e-8, 'expected ' + expected + ' but received ' + value);
}

test('warmup buffers each underlying file once, retries failed media and reuses a ready battle sound without starting it early', async (t) => {
  const { elements, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.prewarmBgmTracks();
  engine.prewarmBgmTracks(['boss', 'town', 'hotspring', 'victory']);
  assert.deepEqual(
    elements.map((el) => el.src),
    ['./assets/audio/bgm_battle.mp3', './assets/audio/bgm_overworld.mp3'],
  );
  assert.ok(
    elements.every(
      (el) => el.loop && el.preload === 'auto' && el.loads === 1 && el.volume === 0 && el.plays === 0,
    ),
  );
  const [battle, town] = elements;
  town.fail();
  engine.prewarmBgmTracks(['town']);
  assert.equal(elements.length, 3);
  battle.currentTime = 2.7;
  engine.playBgm('boss');
  await settle();
  assert.equal(battle.currentTime, 0);
  assert.equal(battle.plays, 1);
  engine.prewarmBgmTracks(['battle']);
  assert.equal(elements.length, 3);
  tick(75);
  close(battle.volume, (0.48 * 75) / 140);
  tick(75);
  close(battle.volume, 0.48);
  engine.playBgm('battle');
  await settle();
  tick(300);
  assert.equal(battle.plays, 1);
  assert.equal(engine.getState().track, 'battle');
  assert.equal(battle.paused, false);
  engine.stopBgm(0);
  assert.equal(battle.paused, true);
  assert.equal(battle.src, '');
});

test('a warming track without metadata is replaced safely; a nonseekable but ready player can still start', async (t) => {
  const { elements, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.prewarmBgmTracks(['battle', 'town']);
  elements[0].readyState = 0;
  engine.playBgm('battle', 0.4);
  await settle();
  assert.equal(elements.length, 3);
  assert.equal(elements[0].plays, 0);
  tick(100);
  close(elements[2].volume, 0.12);
  Object.defineProperty(elements[1], 'currentTime', {
    set() {
      throw new Error('cannot seek a stream');
    },
  });
  engine.playBgm('town', 0.4);
  await settle();
  assert.equal(elements[1].plays, 1);
  tick(100);
  close(elements[1].volume, 0.12);
  engine.stopBgm(0);
  tick(500);
  assert.ok(elements.every((el) => el.paused));
});

test('volume, mute and unmute apply to the whole crossfade while effects remain independently adjustable', async (t) => {
  const { elements, tick, gains } = silentMedia(t);
  const engine = new AudioEngine();
  assert.deepEqual(engine.getState(), {
    track: null,
    muted: false,
    bgmVolume: 0.48,
    sfxVolume: 0.72,
    bgmSource: 'original',
  });
  engine.setBgmVolume(4);
  engine.setSfxVolume(-0.5);
  assert.equal(engine.getState().bgmVolume, 1);
  assert.equal(engine.getState().sfxVolume, 0);
  engine.playBgm('town', 0);
  await settle();
  const first = elements[0];
  assert.equal(first.volume, 1);
  engine.setBgmVolume(0.6);
  engine.setSfxVolume(0.32);
  assert.equal(first.volume, 0.6);
  engine.playBgm('battle', 0.2);
  await settle();
  const second = elements[1];
  tick(50);
  close(first.volume, 0.45);
  close(second.volume, 0.15);
  tick(50);
  close(first.volume, 0.3);
  close(second.volume, 0.3);
  assert.equal(engine.toggleMute(), true);
  assert.equal(first.volume, 0);
  assert.equal(second.volume, 0);
  tick(25);
  assert.equal(first.paused, true);
  assert.equal(first.src, '');
  engine.setBgmVolume(0.2);
  tick(75);
  assert.equal(second.volume, 0);
  assert.equal(engine.toggleMute(), false);
  close(second.volume, 0.2);
  assert.equal(engine.unlock(), true);
  const [master, music, effects] = gains;
  assert.equal(master.gain.value, 1);
  assert.equal(music.gain.value, 0.2);
  assert.equal(effects.gain.value, 0.32);
  engine.setMuted(true);
  engine.setBgmVolume(-5);
  engine.setSfxVolume(10);
  assert.deepEqual(master.gain.changes.slice(-2), [
    ['cancel', 4],
    ['target', 0, 4, 0.04],
  ]);
  assert.deepEqual(music.gain.changes.at(-1), ['target', 0, 4, 0.05]);
  assert.deepEqual(effects.gain.changes.at(-1), ['target', 1, 4, 0.03]);
  engine.stopBgm(0.8);
  assert.equal(second.paused, true);
  assert.equal(engine.getState().track, null);
});

test('rapid track switches stop older fades, and a delayed success or error from a different file cannot silence the active track', async (t) => {
  const { elements, responses, tick, contexts } = silentMedia(t);
  const engine = new AudioEngine();
  const first = Promise.withResolvers(),
    second = Promise.withResolvers();
  responses.push(first.promise, second.promise);
  engine.playBgm('town');
  engine.playBgm('battle');
  engine.playBgm('splash', 0);
  await settle();
  const [town, battle, home] = elements;
  assert.equal(home.volume, 0.48);
  first.resolve();
  second.reject({ name: 'NotSupportedError' });
  town.fail();
  battle.fail();
  await settle();
  assert.equal(engine.getState().track, 'splash');
  assert.equal(home.paused, false);
  close(home.volume, 0.48);
  assert.equal(contexts.length, 0);
  engine.playBgm('town', 0.2);
  await settle();
  tick(50);
  engine.playBgm('battle', 0.2);
  await settle();
  tick(50);
  assert.equal(home.paused, true);
  assert.equal(home.src, '');
  tick(200);
  assert.equal(elements.filter((e) => !e.paused).length, 1);
  engine.stopBgm(0.2);
  tick(210);
  assert.ok(elements.every((el) => el.paused));
});

test('autoplay refusal preserves the requested music and resumes that element on the first gesture', async (t) => {
  const { elements, responses, tick } = silentMedia(t);
  const engine = new AudioEngine();
  responses.push({ reject: 'NotAllowedError' });
  engine.playBgm('splash', 0);
  await settle();
  const original = elements[0];
  assert.equal(engine.getState().track, 'splash');
  assert.equal(original.paused, true);
  assert.equal(original.volume, 0);
  assert.equal(engine.unlock(), true);
  await settle();
  tick(500);
  assert.equal(original.plays, 2);
  assert.equal(original.paused, false);
  close(original.volume, 0.48);
  assert.equal(engine.getState().track, 'splash');
  original.pause();
  responses.push({ reject: 'NotAllowedError' });
  engine.unlock();
  await settle();
  assert.equal(original.paused, true);
  engine.unlock();
  await settle();
  assert.equal(original.paused, false);
  close(original.volume, 0.48);
  engine.stopBgm(0);
});

test('a stopped blocked request cannot restart on a future unlock', async (t) => {
  const { elements, responses } = silentMedia(t);
  const engine = new AudioEngine();
  responses.push({ reject: 'NotAllowedError' });
  engine.playBgm('splash');
  await settle();
  engine.stopBgm();
  engine.unlock();
  await settle();
  assert.equal(engine.getState().track, null);
  assert.equal(elements[0].plays, 1);
  assert.equal(elements[0].paused, true);
});

test('legacy synchronous playback and paused same-source transitions support old webviews', async (t) => {
  const { elements, responses, tick } = silentMedia(t);
  const engine = new AudioEngine();
  responses.push('legacy', 'legacy', 'legacy');
  engine.playBgm('town', 0);
  const el = elements[0];
  assert.equal(el.volume, 0.48);
  el.pause();
  engine.playBgm('route', 0.1);
  tick(100);
  assert.equal(el.paused, false);
  assert.equal(el.plays, 2);
  el.pause();
  engine.unlock();
  assert.equal(el.plays, 3);
  assert.equal(el.paused, false);
  el.pause();
  responses.push('throw');
  engine.unlock();
  await settle();
  assert.equal(el.paused, true);
  engine.unlock();
  await settle();
  assert.equal(el.paused, false);
  engine.playBgm('route', 0.1);
  assert.equal(el.plays, 5);
  engine.stopBgm(0);
});

for (const failure of ['load', 'promise', 'constructor', 'throw', 'paused']) {
  test(
    'an active MP3 ' + failure + ' failure falls back to the silent Web Audio graph and keeps the chosen track',
    async (t) => {
      const { responses, elements, tick, oscillators, contexts } = silentMedia(t);
      const engine = new AudioEngine();
      if (failure === 'constructor')
        globalThis.Audio = class {
          constructor() {
            throw new Error('unavailable');
          }
        };
      if (failure === 'promise') responses.push({ reject: 'NotSupportedError' });
      if (failure === 'throw') responses.push('throw');
      engine.playBgm('town', 0);
      await settle();
      if (failure === 'load') elements[0].fail();
      if (failure === 'paused') {
        elements[0].pause();
        responses.push('throw');
        engine.playBgm('route', 0);
      }
      await settle();
      tick(50);
      assert.equal(engine.getState().track, failure === 'paused' ? 'route' : 'town');
      assert.equal(contexts.length, 1);
      assert.ok(oscillators.length > 0);
      if (elements.length) assert.equal(elements[0].paused, true);
      const count = elements.length;
      engine.playBgm('gym', 0);
      assert.equal(elements.length, count);
      engine.stopBgm(0);
    },
  );
}

test('changing the source while music is active switches players and releases the old synth after the crossfade', async (t) => {
  const { elements, tick, gains, oscillators } = silentMedia(t);
  const engine = new AudioEngine();
  assert.equal(engine.getBgmSource(), 'original');
  engine.playBgm('battle', 0);
  await settle();
  const original = elements[0];
  engine.setBgmSource('synth');
  tick(500);
  assert.equal(engine.getBgmSource(), 'synth');
  assert.equal(original.paused, true);
  assert.ok(oscillators.length > 0);
  const synth = gains[3];
  assert.ok(synth.output === gains[1]);
  engine.setBgmSource('synth');
  engine.prewarmBgmTracks();
  assert.equal(elements.length, 1);
  engine.setBgmSource('original');
  await settle();
  tick(600);
  assert.equal(elements.length, 2);
  assert.equal(elements[1].paused, false);
  assert.equal(elements[1].volume, 0.48);
  assert.equal(synth.output, null);
  engine.stopBgm(0);
});

test('a temporary missing Web Audio context keeps synthesized music pending until a later gesture', async (t) => {
  const { window, Context, contexts, oscillators, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.setBgmSource('synth');
  engine.setMuted(true);
  delete window.AudioContext;
  engine.playBgm('home', 0.1);
  assert.equal(engine.unlock(), false);
  assert.equal(contexts.length, 0);
  assert.equal(engine.getState().track, 'home');
  class WebkitAudio extends Context {
    state = 'suspended';
    resume() {
      return Promise.resolve().then(() => {
        this.state = 'running';
      });
    }
  }
  window.webkitAudioContext = WebkitAudio;
  assert.equal(engine.unlock(), true);
  await settle();
  engine.setMuted(false);
  tick(40);
  assert.equal(contexts[0].state, 'running');
  assert.ok(oscillators.length > 0);
  assert.equal(engine.getState().track, 'home');
  engine.stopBgm(0);
});

test('no audio devices or DOM are required to remember and cancel a requested track', () => {
  const engine = new AudioEngine();
  engine.prewarmBgmTracks();
  engine.playBgm('town');
  engine.playBgm('town');
  engine.playSfx('hover');
  assert.equal(engine.getState().track, 'town');
  assert.equal(engine.unlock(), false);
  engine.stopBgm();
  assert.equal(engine.getState().track, null);
});

test('resuming the audio context after an autoplay rejection wakes the still-pending cue', async (t) => {
  const { responses, window, Context, elements, contexts, tick } = silentMedia(t);
  const pending = Promise.withResolvers();
  window.AudioContext = class extends Context {
    state = 'suspended';
    resume() {
      return pending.promise;
    }
  };
  const engine = new AudioEngine();
  assert.equal(engine.unlock(), true);
  responses.push({ reject: 'NotAllowedError' });
  engine.playBgm('splash', 0);
  await settle();
  const track = elements.find((e) => e.src.endsWith('piano.mp3'));
  assert.equal(track.paused, true);
  contexts[0].state = 'running';
  pending.resolve();
  await settle();
  tick(500);
  assert.equal(track.plays, 2);
  assert.equal(track.paused, false);
  close(track.volume, 0.48);
  engine.stopBgm(0);
});

test('interrupted playback on a reused stream can resume via a gesture; stopping during the fade leaves the element silent', async (t) => {
  const { elements, responses, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.playBgm('town', 0);
  await settle();
  const stream = elements[0];
  stream.pause();
  responses.push({ reject: 'NotAllowedError' });
  engine.playBgm('route', 0.1);
  await settle();
  assert.equal(stream.paused, true);
  assert.equal(stream.plays, 2);
  engine.unlock();
  await settle();
  tick(25);
  assert.equal(stream.paused, false);
  assert.equal(stream.plays, 3);
  engine.stopBgm(0);
  tick(500);
  assert.equal(stream.volume, 0);
  assert.equal(stream.src, '');
});

test('a canceled play does not mark the cached track broken for the next visit', async (t) => {
  const { responses, elements } = silentMedia(t);
  const engine = new AudioEngine();
  responses.push({ reject: 'AbortError' });
  engine.playBgm('home', 0);
  await settle();
  engine.stopBgm(0);
  engine.playBgm('home', 0);
  await settle();
  assert.equal(elements.length, 2);
  assert.equal(elements[1].paused, false);
  assert.equal(elements[1].volume, 0.48);
  engine.stopBgm(0);
});

test('a decoder with no error object still falls back locally without a speaker', async (t) => {
  const { responses, oscillators, tick } = silentMedia(t);
  const engine = new AudioEngine();
  responses.push(Promise.reject(null));
  engine.playBgm('town', 0);
  await settle();
  tick(40);
  assert.ok(oscillators.length > 0);
  assert.equal(engine.getState().track, 'town');
  engine.stopBgm(0);
});

test('a delayed resume on the same file freezes the old fade until playback is ready', async (t) => {
  const { responses, elements, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.playBgm('town', 0.2);
  await settle();
  tick(50);
  const el = elements[0];
  close(el.volume, 0.12);
  el.pause();
  const gate = Promise.withResolvers();
  responses.push(gate.promise);
  engine.playBgm('route', 0.2);
  tick(100);
  close(el.volume, 0.12);
  gate.resolve();
  await settle();
  tick(100);
  close(el.volume, 0.3);
  tick(100);
  close(el.volume, 0.48);
  assert.equal(el.paused, false);
  assert.equal(el.plays, 2);
  engine.stopBgm(0);
});

test('a superseded resume is harmless after moving from the overworld into battle', async (t) => {
  const { responses, elements, tick } = silentMedia(t);
  const engine = new AudioEngine();
  engine.playBgm('town', 0);
  await settle();
  const prior = elements[0];
  prior.pause();
  const gate = Promise.withResolvers();
  responses.push(gate.promise);
  engine.playBgm('route', 0.2);
  engine.playBgm('battle', 0.1);
  gate.resolve();
  await settle();
  tick(300);
  assert.equal(prior.paused, true);
  assert.equal(engine.getState().track, 'battle');
  assert.equal(elements.at(-1).volume, 0.48);
  engine.stopBgm(0);
});
