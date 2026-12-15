// The React tests connect the real adapters, input, combat engine, turn
// resolution and save callbacks to an in-memory presentation sink. Only
// the WebGL renderer is substituted. A real browser exercises that separately.
export let display;
export async function mountBattleStage(options) {
  display = {
    options,
    attacks: [],
    captures: [],
    syncs: [],
    banners: [],
    fainted: [],
    destroyed: false,
    async syncFighter(side, actor, animate) {
      this.syncs.push({ side, actor, animate });
    },
    async playFaint(side) {
      this.fainted.push(side);
    },
    playTurnBanner(text) {
      this.banners.push(text);
    },
    async playAttack(cue, applyImpact) {
      this.attacks.push(cue);
      applyImpact();
    },
    playCapture(cue, onReady) {
      const { promise, resolve } = Promise.withResolvers();
      const capture = {
        cue,
        skips: 0,
        ready() {
          onReady(() => {
            capture.skips++;
            resolve();
          });
        },
        finish: resolve,
      };
      this.captures.push(capture);
      return promise;
    },
    applyQuality(settings) {
      this.quality = settings;
    },
    destroy() {
      this.destroyed = true;
    },
  };
  options.onProgress(50, 'loading');
  options.onReady({ backend: 'test' });
  return display;
}
