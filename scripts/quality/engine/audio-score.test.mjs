import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../../../src/engine/audio.ts';
import { silentMedia, settle } from './silent-media.mjs';

// Validate the generated notes and the audible output path without creating an audio device.
function checkSources(nodes, bus) {
  assert.ok(nodes.length > 0);
  for (const n of nodes) {
    assert.ok(
      Number.isFinite(n.began) && n.began >= 0 && n.ended > n.began && Number.isFinite(n.ended),
      'a source must have a bounded, positive duration',
    );
    let target = n,
      edges = 0;
    while (target && target !== bus) {
      if (target.frequency)
        for (const [operation, value, at] of target.frequency.changes) {
          assert.ok(Number.isFinite(at));
          if (operation !== 'cancel') assert.ok(value > 0 && value < 24000, 'out-of-range pitch');
        }
      target = target.output;
      assert.ok(++edges < 15, 'unexpected routing cycle');
    }
    assert.ok(target === bus, 'source was disconnected or routed to the wrong volume slider');
  }
}

test('eight background scores keep playing through the loop, with the victory cue ending once', (t) => {
  const { contexts, gains, oscillators, buffers, tick, elements } = silentMedia(t);
  const engine = new AudioEngine();
  engine.setBgmSource('synth');
  assert.equal(engine.unlock(), true);
  const [ctx] = contexts,
    [master, music, effects] = gains;
  assert.ok(music.output === master && effects.output === master);
  for (const [track, opening, percussion] of [
    ['splash', [196, 392, 196], false],
    ['home', [196, 392, 196], false],
    ['town', [131, 262, 659], false],
    ['route', [98, 392, 494], true],
    ['hotspring', [880, 175, 698], true],
    ['battle', [140, 110, 220], true],
    ['boss', [140, 73, 147], true],
    ['gym', [140, 131, 523], true],
    ['victory', [523, 262, 523], true],
  ]) {
    const start = ctx.currentTime,
      i = oscillators.length,
      j = buffers.length,
      k = gains.length;
    engine.playBgm(track, 0.12);
    const bus = gains[k];
    assert.ok(bus.output === music);
    assert.deepEqual(bus.gain.changes, [
      ['set', 0.0001, start],
      ['exponential', 1, start + 0.12],
    ]);
    tick(35);
    for (let beat = 0; beat < 155; beat++) {
      ctx.currentTime += 0.2;
      tick(35);
    }
    const tones = oscillators.slice(i),
      samples = buffers.slice(j);
    assert.deepEqual(
      tones.slice(0, 3).map((tone) => Math.round(tone.frequency.changes[0][1])),
      opening,
      track,
    );
    assert.equal(samples.length > 0, percussion, track);
    checkSources([...tones, ...samples], music);
    if (track === 'victory') {
      assert.ok(tones.at(-1).ended - start < 5);
      const size = oscillators.length;
      ctx.currentTime += 5;
      tick(150);
      assert.equal(oscillators.length, size);
    } else assert.ok(tones.at(-1).began - start > 30, track + ' did not loop');
    engine.stopBgm(0.1);
    assert.equal(engine.getState().track, null);
    tick(100);
    assert.ok(bus.output === music);
    tick(150);
    assert.equal(bus.output, null);
  }
  assert.equal(elements.length, 0);
});

test('UI, footsteps, battle and item cues all use the effects volume bus and retain only the last 32 events', (t) => {
  const { oscillators, buffers, gains } = silentMedia(t);
  const engine = new AudioEngine();
  const cues = [
    'click',
    'hover',
    'step',
    'warp',
    'dialogue',
    'attack',
    'hit',
    'crit',
    'superEffective',
    'immune',
    'buff',
    'heal',
    'ballThrow',
    'ballShake',
    'catchSuccess',
    'levelUp',
    'evolve',
    'badge',
    'coin',
    'rouletteTick',
    'rouletteWin',
    'splashDuck',
    'healMachine',
    'ballOpen',
    'turnBanner',
    'hitstopBoom',
    'heartPop',
    'questUnlock',
    'errorBuzz',
    'pickupSweep',
    'pageFlip',
    'shutterWipe',
    'victoryFanfare',
    'footstepWood',
    'footstepGrass',
    'footstepSand',
    'furnitureBounce',
    'alertChime',
    'uiHover',
    'uiOpen',
    'uiClose',
    'cardSnap',
    'hitHeavy',
    'ultimateCharge',
    'ultimateRelease',
    'pageTurn',
  ];
  for (const cue of cues) {
    const i = oscillators.length,
      j = buffers.length;
    engine.playSfx(cue);
    const tones = oscillators.slice(i),
      samples = buffers.slice(j);
    checkSources([...tones, ...samples], gains[2]);
    if (cue === 'catchSuccess') {
      assert.deepEqual(
        tones.map((n) => n.frequency.changes[0][1]),
        [523, 659, 784, 1046, 1318],
      );
      assert.deepEqual(
        tones.map((n) => Math.round((n.began - 4) * 1000)),
        [0, 80, 160, 240, 320],
      );
    }
    if (cue === 'ballShake')
      assert.deepEqual(
        tones.map((n) => n.frequency.changes[0][1]),
        [260, 380],
      );
    if (cue === 'healMachine') assert.equal(tones.length, 10);
    if (cue === 'hitHeavy') assert.ok(samples.length > 0);
  }
  assert.deepEqual(engine.getRecentSfx(), cues.slice(-32));
  const count = oscillators.length + buffers.length;
  engine.setMuted(true);
  engine.playSfx('click');
  engine.playSfx('footstepGrass');
  assert.equal(oscillators.length + buffers.length, count);
  assert.deepEqual(engine.getRecentSfx(), [...cues, 'click', 'footstepGrass'].slice(-32));
});

test('a suspended audio graph waits for a working resume and ignores failed legacy calls', async (t) => {
  const { Context, window, contexts, oscillators, tick } = silentMedia(t);
  let mode = 'sync';
  window.AudioContext = class extends Context {
    state = 'suspended';
    resume() {
      if (mode === 'sync') throw new Error('gesture required');
      if (mode === 'reject') return Promise.reject(new Error('blocked'));
      if (mode === 'old') return;
      this.state = 'running';
      return Promise.resolve();
    }
  };
  const engine = new AudioEngine();
  engine.setBgmSource('synth');
  engine.playBgm('gym', 0);
  for (mode of ['sync', 'reject', 'old']) {
    assert.equal(engine.unlock(), true);
    await settle();
    tick(70);
    assert.equal(oscillators.length, 0);
  }
  mode = 'allowed';
  assert.equal(engine.unlock(), true);
  await settle();
  tick(35);
  assert.ok(oscillators.length > 0);
  assert.equal(contexts.length, 1);
  engine.stopBgm(0);
  tick(250);
});

test('manual instrument previews without an audio context do not touch the output', () => {
  const engine = new AudioEngine();
  for (const method of [
    'playPiano',
    'playCelesta',
    'playWarmPad',
    'playMarimba',
    'playPluck',
    'playFlute',
    'playRockBass',
    'playPowerChord',
    'playSynthLead',
    'playBrass',
    'playKick',
    'playSnare',
    'playHat',
    'playSteamNoise',
  ]) {
    assert.equal(engine[method](69, 1, 0.3, 0.25, {}), undefined);
  }
});
