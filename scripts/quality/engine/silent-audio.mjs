import { browserGlobals } from './browser.mjs';

// Record Web Audio scheduling locally. No device, speakers or media files are opened.
function parameter() {
  const changes = [];
  return {
    value: 0,
    changes,
    setValueAtTime(...args) {
      changes.push(['set', ...args]);
    },
    linearRampToValueAtTime(...args) {
      changes.push(['linear', ...args]);
    },
    exponentialRampToValueAtTime(...args) {
      changes.push(['exponential', ...args]);
    },
    cancelScheduledValues(...args) {
      changes.push(['cancel', ...args]);
    },
    setTargetAtTime(...args) {
      changes.push(['target', ...args]);
    },
  };
}

function node() {
  return {
    connect(destination) {
      this.output = destination;
      return destination;
    },
    disconnect() {
      this.output = null;
    },
    start(t) {
      this.began = t;
    },
    stop(t) {
      this.ended = t;
    },
  };
}

export function silentBrowser(t) {
  const oscillators = [],
    gains = [],
    filters = [],
    buffers = [],
    contexts = [];
  class Context {
    currentTime = 4;
    sampleRate = 32;
    destination = {};
    state = 'running';
    constructor() {
      contexts.push(this);
    }
    createGain() {
      const item = { ...node(), gain: parameter() };
      gains.push(item);
      return item;
    }
    createOscillator() {
      const item = { ...node(), frequency: parameter() };
      oscillators.push(item);
      return item;
    }
    createBuffer(channels, length, sampleRate) {
      const storage = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        length,
        sampleRate,
        getChannelData(channel) {
          return storage[channel];
        },
      };
    }
    createBiquadFilter() {
      const item = { ...node(), frequency: parameter(), Q: parameter() };
      filters.push(item);
      return item;
    }
    createBufferSource() {
      const item = { ...node(), playbackRate: parameter() };
      buffers.push(item);
      return item;
    }
  }
  const window = { AudioContext: Context };
  browserGlobals(t, { window, Audio: undefined });
  return { oscillators, gains, filters, buffers, contexts, window, Context };
}
