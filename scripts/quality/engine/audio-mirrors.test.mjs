import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { silentMedia, settle } from './silent-media.mjs';

// Supply a streaming-capable Vite mirror to the normal asset router.
// All consumers still run the real application code; media is entirely in memory.
const router = new URL('../../../src/utils/assetUrl.ts', import.meta.url).href;
const config = { VITE_ASSET_MIRRORS: 'stream|Test stream|https://audio.invalid|range' };
const hook = registerHooks({
  load(id, context, next) {
    const result = next(id, context);
    if (id !== router) return result;
    const script = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: 'import.meta.env=' + JSON.stringify(config) + ';\n' + script };
  },
});
const { AudioEngine } = await import('../../../src/engine/audio.ts').finally(() => hook.deregister());

for (const failure of ['event', 'rejection']) {
  test(
    'a streaming mirror ' + failure + ' retries the local recording before falling back to synthesis',
    async (t) => {
      const { elements, responses, contexts, tick, oscillators } = silentMedia(t);
      const engine = new AudioEngine();
      if (failure === 'rejection') responses.push({ reject: 'NotSupportedError' });
      engine.playBgm('splash', 0.1);
      const failed = elements[0];
      assert.ok(failed.src.startsWith('https://audio.invalid/'));
      if (failure === 'event') failed.fail();
      await settle();
      tick(150);
      assert.equal(failed.paused, true);
      assert.equal(elements.length, 2);
      const local = elements[1];
      assert.equal(local.src, './assets/audio/bgm_piano.mp3');
      assert.equal(local.volume, 0.48);
      assert.equal(local.paused, false);
      assert.equal(contexts.length, 0);
      local.fail();
      await settle();
      tick(50);
      assert.equal(contexts.length, 1);
      assert.ok(oscillators.length > 0);
      assert.equal(engine.getState().track, 'splash');
      engine.stopBgm(0);
    },
  );
}
