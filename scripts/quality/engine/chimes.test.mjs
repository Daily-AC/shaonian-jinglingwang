import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../../../src/engine/audio.ts';
import { silentBrowser } from './silent-audio.mjs';

test('the three lanterns play C, E and G with two decaying partials on the shared effects bus', (t) => {
  const { contexts, oscillators, gains } = silentBrowser(t);
  const audio = new AudioEngine();
  audio.setSfxVolume(0.35);
  for (const [index, hz] of [523.25, 659.25, 783.99].entries()) {
    audio.playChime(index);
    assert.equal(contexts.length, 1);
    const [master, music, effects] = gains;
    assert.equal(effects.gain.value, 0.35);
    assert.equal(effects.output, master);
    assert.equal(master.output, contexts[0].destination);
    assert.notEqual(effects, music);
    const tones = oscillators.slice(index * 3);
    assert.equal(tones.length, 3);
    for (const [i, [shape, start, finish, duration, peak]] of [
      ['sine', hz, hz, 0.65, 0.16],
      ['sine', hz * 2.003, hz * 2, 0.4, 0.045],
      ['triangle', hz * 3, hz * 3, 0.18, 0.015],
    ].entries()) {
      const tone = tones[i];
      assert.equal(tone.type, shape);
      assert.equal(tone.output.output, effects);
      assert.equal(tone.began, 4);
      assert.ok(Math.abs(tone.ended - (4 + duration + 0.02)) < 1e-10);
      assert.deepEqual(tone.frequency.changes, [
        ['set', start, 4],
        ...(i === 1 ? [['exponential', finish, 4 + duration]] : []),
      ]);
      assert.deepEqual(tone.output.gain.changes, [
        ['set', 0.0001, 4],
        ['linear', peak, 4.008],
        ['exponential', 0.0001, 4 + duration],
      ]);
    }
  }
  audio.setMuted(true);
  audio.playChime(0);
  assert.equal(oscillators.length, 9);
  audio.setMuted(false);
  audio.playChime(2);
  assert.equal(oscillators.length, 12);
});

test('mute, denied unlock and a disconnected effects bus never emit a note', (t) => {
  const audio = new AudioEngine();
  assert.equal(audio.playChime(0), undefined);
  const { contexts, window, oscillators, Context } = silentBrowser(t);
  audio.setMuted(true);
  audio.playChime(0);
  assert.equal(contexts.length, 0);
  audio.setMuted(false);
  window.AudioContext = class {
    constructor() {
      throw new Error('disabled');
    }
  };
  audio.playChime(1);
  assert.equal(oscillators.length, 0);
  window.AudioContext = Context;
  assert.equal(audio.unlock(), true);
  t.mock.method(audio, 'unlock', () => false);
  audio.playChime(1);
  assert.equal(oscillators.length, 0, 'a rejected unlock must not schedule notes on an old context');
  const unconnected = new AudioEngine();
  t.mock.method(unconnected, 'unlock', () => true);
  const tone = t.mock.method(unconnected, 'tone');
  unconnected.playChime(2);
  assert.equal(tone.mock.callCount(), 0);
});
