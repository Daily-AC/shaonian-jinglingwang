import { silentBrowser } from './silent-audio.mjs';
import { browserGlobals } from './browser.mjs';

export async function settle() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

// Simulated media elements only. Never give the browser a URL or open a speaker.
export function silentMedia(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1700000000000 });
  const web = silentBrowser(t);
  const elements = [],
    responses = [];
  class Media extends EventTarget {
    readyState = 1;
    paused = true;
    error = null;
    volume = 1;
    loads = 0;
    plays = 0;
    stops = 0;
    currentTime = 0;
    constructor(url) {
      super();
      this.src = url;
      elements.push(this);
    }
    // HTMLMediaElement supports both addEventListener and the onerror property.
    set onerror(fn) {
      if (this.handler) this.removeEventListener('error', this.handler);
      this.handler = fn;
      if (fn) this.addEventListener('error', fn);
    }
    pause() {
      this.paused = true;
      this.stops++;
    }
    removeAttribute(key) {
      if (key === 'src') this.src = '';
    }
    load() {
      this.loads++;
    }
    play() {
      this.plays++;
      const next = responses.shift();
      if (next === 'throw') throw new Error('media rejected');
      if (next?.reject) {
        this.paused = true;
        return Promise.reject({ name: next.reject });
      }
      this.paused = false;
      return next === 'legacy' ? undefined : (next ?? Promise.resolve());
    }
    fail() {
      this.error = { code: 3 };
      this.paused = true;
      this.dispatchEvent(new Event('error'));
    }
  }
  browserGlobals(t, { Audio: Media });
  function tick(ms) {
    for (let n = 0; n < ms; n += 5) t.mock.timers.tick(Math.min(5, ms - n));
  }
  return { ...web, elements, responses, tick, Media };
}
