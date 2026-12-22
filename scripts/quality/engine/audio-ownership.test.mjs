import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../../../src/engine/audio.ts';
import { silentMedia, settle } from './silent-media.mjs';

const pairs = [
  ['battle', 'boss'],
  ['splash', 'home'],
];
for (const [from, to] of pairs) {
  test('a late play receipt from ' + from + ' cannot silence ' + to + ' or reset its fade', async (t) => {
    const { responses, elements, tick } = silentMedia(t);
    const gate = Promise.withResolvers();
    responses.push(gate.promise);
    const engine = new AudioEngine();
    engine.playBgm(from, 0.45);
    const audio = elements[0],
      url = audio.src;
    assert.equal(audio.paused, false);
    engine.playBgm(to, 0.2);
    tick(50);
    assert.equal(audio.volume, 0.12);
    gate.resolve();
    await settle();
    tick(50);
    assert.equal(engine.getState().track, to);
    assert.equal(elements.length, 1);
    assert.equal(audio.paused, false);
    assert.equal(audio.src, url);
    assert.equal(audio.volume, 0.24);
    assert.equal(audio.plays, 1);
    tick(100);
    assert.equal(audio.volume, 0.48);
    engine.stopBgm(0);
    assert.equal(audio.paused, true);
    assert.equal(audio.src, '');
  });

  test(
    'a decode failure after ' + from + ' changes to ' + to + ' falls back to the current score',
    async (t) => {
      const { elements, tick, contexts, oscillators } = silentMedia(t);
      const engine = new AudioEngine();
      engine.playBgm(from, 0);
      await settle();
      const original = elements[0];
      engine.playBgm(to, 0.1);
      tick(100);
      assert.equal(original.paused, false);
      original.fail();
      await settle();
      tick(50);
      assert.equal(engine.getState().track, to);
      assert.equal(original.src, '');
      assert.equal(contexts.length, 1);
      assert.ok(oscillators.length > 0, 'a failed stream must resume on the score for the active scene');
      if (to === 'route') assert.equal(Math.round(oscillators[0].frequency.changes[0][1]), 98);
      if (to === 'boss') assert.equal(Math.round(oscillators[1].frequency.changes[0][1]), 73);
      engine.stopBgm(0);
    },
  );

  test(
    'synchronous playback and fully started music stay seamless between ' + from + ' and ' + to,
    async (t) => {
      const { responses, elements, tick } = silentMedia(t);
      for (const legacy of [true, false]) {
        if (legacy) responses.push('legacy');
        const engine = new AudioEngine();
        engine.playBgm(from, 0.1);
        if (!legacy) {
          await settle();
          tick(100);
        }
        const audio = elements.at(-1);
        audio.currentTime = 3.2;
        engine.playBgm(to, 0.1);
        await settle();
        tick(100);
        assert.equal(audio.currentTime, 3.2);
        assert.equal(audio.paused, false);
        assert.equal(audio.plays, 1);
        assert.equal(audio.volume, 0.48);
        engine.stopBgm(0);
      }
    },
  );
}

test('a late first request cannot unmute the replacement or a newer gesture-based resume', async (t) => {
  const { elements, responses, tick } = silentMedia(t);
  const first = Promise.withResolvers(),
    resumed = Promise.withResolvers();
  const engine = new AudioEngine();
  responses.push(first.promise, resumed.promise);
  engine.setMuted(true);
  engine.playBgm('battle', 0.4);
  const el = elements[0];
  el.pause();
  engine.playBgm('boss', 0.1);
  first.resolve();
  await settle();
  assert.equal(el.paused, false);
  assert.ok(el.src);
  resumed.resolve();
  await settle();
  tick(120);
  assert.equal(el.volume, 0);
  engine.setMuted(false);
  assert.equal(el.volume, 0.48);
  engine.stopBgm(0);
});

test('a first-packet media error and its rejected play promise recover once, after a same-file transition', async (t) => {
  const { responses, elements, tick, oscillators, contexts } = silentMedia(t);
  const gate = Promise.withResolvers();
  responses.push(gate.promise);
  const engine = new AudioEngine();
  engine.playBgm('battle', 0);
  engine.playBgm('boss', 0);
  const original = elements[0];
  original.fail();
  gate.reject({ name: 'NotSupportedError' });
  await settle();
  tick(50);
  assert.equal(contexts.length, 1);
  assert.equal(engine.getState().track, 'boss');
  assert.ok(oscillators.length > 0);
  assert.equal(original.src, '');
  engine.stopBgm(0);
  tick(300);
  assert.ok(elements.every((e) => e.paused));
});

test('after a genuine file replacement, the old completion and error cannot restart retired media', async (t) => {
  const { responses, elements, tick, contexts } = silentMedia(t);
  const gate = Promise.withResolvers();
  responses.push(gate.promise);
  const engine = new AudioEngine();
  engine.playBgm('home', 0.2);
  engine.playBgm('battle', 0.1);
  const [old, active] = elements;
  old.fail();
  gate.resolve();
  await settle();
  tick(100);
  assert.equal(old.paused, true);
  assert.equal(old.src, '');
  assert.equal(engine.getState().track, 'battle');
  assert.equal(active.paused, false);
  assert.equal(active.volume, 0.48);
  assert.equal(contexts.length, 0);
  engine.stopBgm(0);
});

test('a delayed rejection from an earlier attempt cannot invalidate a successful newer gesture on the same file', async (t) => {
  const { responses, elements, contexts, tick } = silentMedia(t);
  const first = Promise.withResolvers();
  responses.push(first.promise);
  const engine = new AudioEngine();
  engine.playBgm('battle', 0.1);
  const el = elements[0],
    url = el.src;
  el.pause();
  engine.playBgm('boss', 0.1);
  await settle();
  tick(100);
  assert.equal(el.plays, 2);
  assert.equal(el.volume, 0.48);
  first.reject({ name: 'NotSupportedError' });
  await settle();
  assert.equal(el.src, url);
  assert.equal(el.paused, false);
  assert.equal(contexts.length, 0);
  assert.equal(engine.getState().track, 'boss');
  engine.stopBgm(0);
});

test('a retired file still fading out is released immediately if its old initial play starts late', async (t) => {
  const { responses, elements, tick } = silentMedia(t);
  const first = Promise.withResolvers();
  responses.push(first.promise);
  const engine = new AudioEngine();
  engine.playBgm('splash', 0.4);
  engine.playBgm('home', 0.1);
  tick(80);
  const previous = elements[0];
  assert.ok(previous.volume > 0);
  engine.playBgm('battle', 0.4);
  await settle();
  assert.equal(previous.paused, false);
  first.resolve();
  await settle();
  assert.equal(previous.paused, true);
  assert.equal(previous.src, '');
  tick(420);
  assert.equal(elements[1].paused, false);
  assert.equal(elements[1].volume, 0.48);
  engine.stopBgm(0);
});

test('the media error and its later promise rejection cannot trigger two recoveries of a single score', async (t) => {
  const { responses, elements, tick, oscillators, contexts } = silentMedia(t);
  const first = Promise.withResolvers();
  responses.push(first.promise);
  const engine = new AudioEngine();
  engine.playBgm('gym', 0.25);
  elements[0].fail();
  await settle();
  tick(50);
  const count = oscillators.length;
  assert.ok(count > 0);
  first.reject({ name: 'NotSupportedError' });
  await settle();
  tick(70);
  assert.equal(oscillators.length, count, 'the opening notes must not be scheduled a second time');
  contexts[0].currentTime += 0.5;
  tick(70);
  assert.ok(oscillators.length > count);
  assert.equal(engine.getState().track, 'gym');
  engine.stopBgm(0);
});

test('an MP3 failure during a fade releases its playback timer as synthesis takes over', async (t) => {
  const { elements, tick, oscillators } = silentMedia(t);
  const running = new Set();
  const begin = globalThis.setInterval,
    end = globalThis.clearInterval;
  t.mock.method(globalThis, 'setInterval', (fn, ms, ...args) => {
    const timer = begin(fn, ms, ...args);
    running.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    running.delete(timer);
    end(timer);
  });
  const engine = new AudioEngine();
  engine.playBgm('gym', 0.45);
  await settle();
  tick(25);
  assert.equal(running.size, 1);
  const [fade] = running;
  elements[0].fail();
  await settle();
  assert.equal(running.has(fade), false);
  assert.equal(running.size, 1);
  tick(50);
  assert.ok(oscillators.length > 0);
  engine.stopBgm(0);
  assert.equal(running.size, 0);
});

test('a stale rejected unlock attempt on the same element cannot clear htmlPlayPending for a newer attempt', async (t) => {
  const { responses, elements, tick } = silentMedia(t);
  const staleUnlock = Promise.withResolvers();
  const freshPlay = Promise.withResolvers();
  const engine = new AudioEngine();
  engine.playBgm('battle', 0);
  await settle();
  const el = elements[0];
  el.pause();
  responses.push(staleUnlock.promise, freshPlay.promise);
  engine.unlock();
  el.pause();
  engine.playBgm('boss', 0.2);
  staleUnlock.reject({ name: 'NotAllowedError' });
  await settle();
  // While freshPlay is still pending, htmlPlayPending must stay true (volume does not ramp before freshPlay resolves).
  el.volume = 0;
  tick(100);
  assert.equal(el.volume, 0);
  freshPlay.resolve();
  await settle();
  tick(220);
  assert.equal(el.paused, false);
  assert.equal(el.volume, 0.48);
  engine.stopBgm(0);
});

test('subscribeMute notifies listeners only on mute transitions, isolates listener errors and honors unsubscribe', (t) => {
  silentMedia(t);
  const engine = new AudioEngine();
  engine.setMuted(false);
  const seenA = [];
  const seenB = [];
  const unsubThrow = engine.subscribeMute(() => {
    throw new Error('listener boom');
  });
  const unsubA = engine.subscribeMute((m) => seenA.push(m));
  const unsubB = engine.subscribeMute((m) => seenB.push(m));

  assert.equal(engine.isMuted(), false);
  engine.setMuted(false); // no-op transition
  assert.deepEqual(seenA, []);

  assert.equal(engine.toggleMute(), true);
  assert.equal(engine.isMuted(), true);
  assert.deepEqual(seenA, [true]);
  assert.deepEqual(seenB, [true]);

  unsubA();
  unsubThrow();
  assert.equal(engine.toggleMute(), false);
  assert.equal(engine.isMuted(), false);
  assert.deepEqual(seenA, [true]);
  assert.deepEqual(seenB, [true, false]);
  unsubB();
});
