/**
 * Wave 2B Pure Web Audio Battle Juice Synthesizer (`src/v2/battle/battleJuiceAudio.ts`)
 *
 * - Zero external audio files (pure Web Audio synthesis)
 * - Master DynamicsCompressor (-10dB, ratio 10, attack 2ms) prevents multi-hit clipping
 * - Stereo panning (player left / enemy right) + micro-pitch jitter + pentatonic combo climb
 * - Escalating 3-shake capture heartbeat + shiny crystal Lydian burst + deterministic species cry
 * - Strictly respects the in-game mute toggle (defaults muted; zero audio in headless tests)
 */

import { audio } from '../../engine/audio.ts';

const PENTATONIC_HZ = [
  523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0,
] as const;

const SHINY_LYDIAN_HZ = [
  523.25, 659.25, 783.99, 987.77, 1174.66, 1479.98, 1567.98, 2093.0,
] as const;

export type JuiceAudioEventType =
  | 'hit'
  | 'ultimateCharge'
  | 'ultimateRelease'
  | 'nianshouUltimate'
  | 'ballThrow'
  | 'captureBeam'
  | 'captureShake'
  | 'captureSuccess'
  | 'captureShinyBurst'
  | 'captureBreakout'
  | 'speciesCry';

export interface JuiceAudioPayload {
  tier?: number;
  combo?: number;
  element?: string;
  pan?: number;
  step?: 1 | 2 | 3;
  isShiny?: boolean;
  isMega?: boolean;
  speciesId?: string;
  skillId?: string;
  scale?: number;
}

interface SynthBus {
  masterGain: GainNode;
  compressor: DynamicsCompressorNode;
  sfxBus: GainNode;
}

function hashString32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function buildNoiseBuffer(ctx: BaseAudioContext, durationSec = 1.0): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const len = Math.max(1, Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  let s = 0x9e3779b9;
  for (let i = 0; i < len; i += 1) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    data[i] = ((s >>> 0) / 2147483648) - 1;
  }
  return buf;
}

function createBusGraph(ctx: BaseAudioContext, volume = 0.72): SynthBus {
  const masterGain = ctx.createGain();
  masterGain.gain.value = volume;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 12;
  compressor.ratio.value = 10;
  compressor.attack.value = 0.002;
  compressor.release.value = 0.14;

  const sfxBus = ctx.createGain();
  sfxBus.gain.value = 1.0;

  sfxBus.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  return { masterGain, compressor, sfxBus };
}

function connectWithPan(ctx: BaseAudioContext, node: AudioNode, dest: AudioNode, pan = 0): void {
  if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.01) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(panner);
    panner.connect(dest);
    return;
  }
  node.connect(dest);
}

/** Deterministic cry signature parameters (verifiable in Node without Web Audio). */
export function computeSpeciesCrySignature(speciesId: string, scale = 1.0): {
  baseFreq: number;
  endFreq: number;
  modRate: number;
  modDepth: number;
} {
  const clampedScale = Math.max(0.75, Math.min(1.25, scale));
  if (speciesId === 'nianshou') {
    const baseFreq = 132 / Math.pow(clampedScale, 1.1);
    return {
      baseFreq,
      endFreq: baseFreq * 0.59,
      modRate: 26,
      modDepth: 72,
    };
  }
  const h = hashString32(String(speciesId || 'youyalu'));
  const baseFreq = (210 + (h % 360)) / Math.pow(clampedScale, 1.35);
  const bendRatio = 0.72 + ((h >>> 8) % 85) / 100;
  const modRate = 18 + ((h >>> 16) % 42);
  const modDepth = 25 + ((h >>> 22) % 95);
  return { baseFreq, endFreq: baseFreq * bendRatio, modRate, modDepth };
}

/** Pure audio scheduler compatible with both AudioContext and OfflineAudioContext. */
export function scheduleJuiceCue(
  ctx: BaseAudioContext,
  bus: SynthBus,
  noiseBuffer: AudioBuffer,
  eventType: JuiceAudioEventType,
  payload: JuiceAudioPayload = {},
  baseTime = 0,
  jitterSeed = 1,
): number {
  const t0 = baseTime;
  const pan = payload.pan ?? 0;
  const microJitter = 1 + (((jitterSeed * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.06;

  const oscTone = (
    type: OscillatorType,
    fStart: number,
    fEnd: number,
    dur: number,
    vol: number,
    delay = 0,
    filterFreq = 0,
  ) => {
    const t = t0 + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, fStart), t);
    if (fEnd !== fStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), t + Math.max(0.01, dur));
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.008, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    if (filterFreq > 0) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(filterFreq, t);
      flt.frequency.exponentialRampToValueAtTime(Math.max(180, filterFreq * 0.35), t + dur);
      osc.connect(flt);
      flt.connect(g);
    } else {
      osc.connect(g);
    }
    connectWithPan(ctx, g, bus.sfxBus, pan);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  const noiseBurst = (
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    dur: number,
    vol: number,
    delay = 0,
  ) => {
    const t = t0 + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(Math.max(40, freqStart), t);
    if (freqEnd !== freqStart) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + Math.max(0.01, dur));
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.006, dur * 0.15));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    connectWithPan(ctx, g, bus.sfxBus, pan);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

  const fmZap = (
    carrierStart: number,
    carrierEnd: number,
    modFreq: number,
    modDepth: number,
    dur: number,
    vol: number,
    delay = 0,
  ) => {
    const t = t0 + delay;
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const outGain = ctx.createGain();
    car.type = 'sine';
    mod.type = 'triangle';
    car.frequency.setValueAtTime(Math.max(30, carrierStart), t);
    car.frequency.exponentialRampToValueAtTime(Math.max(30, carrierEnd), t + dur);
    mod.frequency.setValueAtTime(modFreq, t);
    modGain.gain.setValueAtTime(modDepth, t);
    modGain.gain.exponentialRampToValueAtTime(1, t + dur);
    outGain.gain.setValueAtTime(0.0001, t);
    outGain.gain.linearRampToValueAtTime(vol, t + 0.006);
    outGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    mod.connect(modGain);
    modGain.connect(car.frequency);
    car.connect(outGain);
    connectWithPan(ctx, outGain, bus.sfxBus, pan);
    car.start(t);
    mod.start(t);
    car.stop(t + dur + 0.02);
    mod.stop(t + dur + 0.02);
  };

  switch (eventType) {
    case 'hit': {
      const tier = payload.tier ?? 1;
      const combo = Math.max(1, payload.combo ?? 1);
      const el = payload.element ?? '普';

      if (tier === 0) {
        oscTone('triangle', 420 * microJitter, 280, 0.08, 0.18, 0);
        oscTone('sine', 890 * microJitter, 620, 0.07, 0.11, 0.015);
        return 0.14;
      }

      const subStart = (140 + tier * 14) * microJitter;
      const subEnd = Math.max(28, 48 - tier * 4);
      const subDur = 0.12 + tier * 0.036;
      const subVol = Math.min(0.6, 0.3 + tier * 0.07);
      oscTone('sine', subStart, subEnd, subDur, subVol, 0);
      if (tier >= 3) {
        oscTone('triangle', subStart * 1.45, subEnd * 1.2, subDur * 0.75, 0.24, 0.004, 1800);
      }

      noiseBurst(
        'bandpass',
        1800 + tier * 240,
        720,
        1.4,
        0.08 + tier * 0.016,
        Math.min(0.38, 0.16 + tier * 0.045),
        0,
      );

      if (el === '火' || el === '龙') {
        noiseBurst('lowpass', 1600, 320, 0.9, 0.16 + tier * 0.025, 0.2, 0.01);
        oscTone('sawtooth', 260 * microJitter, 95, 0.14, 0.13, 0.008, 1400);
      } else if (el === '电' || el === '圣') {
        fmZap(1180 * microJitter, 340, 210, 420, 0.15, 0.18, 0.005);
      } else if (el === '冰' || el === '水') {
        oscTone('sine', 1560 * microJitter, 1620, 0.15, 0.13, 0.01);
        noiseBurst('bandpass', 3200, 1100, 2.2, 0.13, 0.14, 0);
      } else if (el === '草' || el === '虫' || el === '毒') {
        noiseBurst('bandpass', 2600, 4200, 2.5, 0.11, 0.15, 0);
        oscTone('triangle', 640 * microJitter, 960, 0.09, 0.13, 0.01);
      } else {
        oscTone('sawtooth', 320 * microJitter, 110, 0.12, 0.13, 0.005, 1900);
      }

      const noteIdx = Math.min(PENTATONIC_HZ.length - 1, combo - 1);
      const comboHz = PENTATONIC_HZ[noteIdx]!;
      oscTone(
        'triangle',
        comboHz,
        comboHz * 1.015,
        0.12 + tier * 0.022,
        Math.min(0.22, 0.11 + tier * 0.02),
        0.018,
      );
      if (tier >= 2) {
        oscTone('sine', comboHz * 1.5, comboHz * 1.5, 0.15, 0.12, 0.036);
      }
      if (tier >= 5) {
        SHINY_LYDIAN_HZ.slice(0, 6).forEach((f, idx) => {
          oscTone('triangle', f, f * 1.008, 0.3, 0.12, 0.055 + idx * 0.03, 4600);
        });
        return 0.68;
      }
      return 0.34;
    }

    case 'ultimateCharge': {
      oscTone('sine', 180, 1180, 0.3, 0.22, 0);
      oscTone('sawtooth', 220, 880, 0.28, 0.12, 0.02, 2400);
      return 0.38;
    }

    case 'ultimateRelease': {
      if (payload.skillId === 'suiyan_shenpao') {
        return scheduleJuiceCue(ctx, bus, noiseBuffer, 'nianshouUltimate', payload, baseTime, jitterSeed);
      }
      oscTone('sine', 165, 28, 0.36, 0.54, 0);
      noiseBurst('lowpass', 2400, 260, 0.8, 0.32, 0.3, 0.01);
      fmZap(960, 140, 160, 580, 0.28, 0.2, 0.015);
      return 0.52;
    }

    case 'nianshouUltimate': {
      // 1. 贺岁战鼓重击 + 铜锣泛音震荡
      oscTone('sine', 132 * microJitter, 34, 0.44, 0.52, 0);
      oscTone('triangle', 220 * microJitter, 206, 0.56, 0.2, 0.008, 2200);
      oscTone('sine', 311 * microJitter, 294, 0.5, 0.14, 0.012);
      fmZap(466 * microJitter, 415, 74, 150, 0.46, 0.13, 0.015);
      // 2. 岁焰烈火咆哮冲击波
      noiseBurst('lowpass', 2600, 260, 0.85, 0.38, 0.3, 0.012);
      oscTone('sawtooth', 168 * microJitter, 68, 0.34, 0.16, 0.02, 1300);
      // 3. 新春爆竹连环脆响（6 连发高频短促爆裂）
      const firecrackerSchedule: readonly [number, number, number][] = [
        [0.04, 3400, 0.24],
        [0.088, 4200, 0.2],
        [0.138, 3000, 0.25],
        [0.192, 4600, 0.22],
        [0.254, 3600, 0.26],
        [0.325, 4900, 0.28],
      ];
      for (const [delay, freq, vol] of firecrackerSchedule) {
        noiseBurst('bandpass', freq * microJitter, freq * 0.52, 1.9, 0.044, vol, delay);
        oscTone('square', freq * 0.28, freq * 0.11, 0.032, vol * 0.32, delay, 3200);
      }
      // 4. 瑞光五声音阶收尾和弦
      [523.25, 659.25, 783.99, 1046.5].forEach((hz, idx) => {
        oscTone('triangle', hz, hz * 1.006, 0.24, 0.1, 0.12 + idx * 0.045, 4200);
      });
      return 0.68;
    }

    case 'ballThrow': {
      oscTone('sine', 280, 960, 0.18, 0.2, 0);
      oscTone('triangle', 960, 460, 0.15, 0.13, 0.13);
      return 0.32;
    }

    case 'captureBeam': {
      noiseBurst('highpass', 5200, 2800, 1.2, 0.035, 0.18, 0);
      oscTone('square', 1320, 520, 0.045, 0.12, 0, 2800);
      oscTone('sine', 240, 740, 0.42, 0.2, 0.03);
      if (payload.isShiny) {
        oscTone('sine', 1046.5, 2093, 0.38, 0.1, 0.05);
      }
      return 0.48;
    }

    case 'captureShake': {
      const step = Math.max(1, Math.min(3, payload.step ?? 1));
      const baseHz = step === 1 ? 260 : step === 2 ? 360 : 510;
      const peakHz = baseHz * 1.46;
      oscTone('triangle', baseHz, peakHz, 0.11, 0.2, 0);
      oscTone('triangle', peakHz, baseHz * 0.92, 0.1, 0.15, 0.1);
      oscTone('sine', peakHz * 2, peakHz * 2.04, 0.14, 0.08 + step * 0.025, 0.04);
      // Lub-dub heartbeat sub-thump
      oscTone('sine', 96 + step * 8, 38, 0.09, 0.28 + step * 0.05, 0.01);
      oscTone('sine', 84 + step * 8, 34, 0.08, 0.2 + step * 0.04, 0.12);
      return 0.28;
    }

    case 'captureSuccess': {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      notes.forEach((f, i) => {
        const dur = i === 4 ? 0.42 : 0.13;
        oscTone('triangle', f, f * 1.005, dur, 0.2, i * 0.072);
        oscTone('sine', f * 2, f * 2, dur * 0.7, 0.07, i * 0.072 + 0.006);
      });
      oscTone('sine', 130, 44, 0.16, 0.3, 0.28);
      return 0.82;
    }

    case 'captureShinyBurst': {
      oscTone('sine', 148, 28, 0.42, 0.52, 0);
      noiseBurst('highpass', 4800, 2200, 1.0, 0.24, 0.26, 0);
      fmZap(1760, 3520, 310, 460, 0.2, 0.16, 0.01);
      SHINY_LYDIAN_HZ.forEach((f, i) => {
        const delay = 0.035 + i * 0.05;
        const dur = i >= 6 ? 0.48 : 0.26;
        oscTone('sine', f, f * 1.004, dur, 0.16, delay);
        oscTone('triangle', f * 2, f * 2, dur * 0.6, 0.07, delay + 0.008);
      });
      return 0.96;
    }

    case 'captureBreakout': {
      oscTone('sine', 140, 42, 0.2, 0.42, 0);
      noiseBurst('bandpass', 2600, 900, 1.3, 0.18, 0.28, 0);
      oscTone('sawtooth', 460, 135, 0.22, 0.18, 0.02, 2200);
      return 0.32;
    }

    case 'speciesCry': {
      const sig = computeSpeciesCrySignature(payload.speciesId ?? 'youyalu', payload.scale ?? 1.0);
      if (payload.speciesId === 'nianshou') {
        // 年兽专属低沉瑞兽咆哮：深沉胸腔共鸣 + 炽焰鼻息 + 圣金余韵
        oscTone('sawtooth', 118 * microJitter, 62, 0.34, 0.22, 0, 680);
        fmZap(sig.baseFreq * microJitter, sig.endFreq, sig.modRate, sig.modDepth, 0.34, 0.26, 0.008);
        noiseBurst('bandpass', 920, 340, 1.3, 0.24, 0.18, 0.02);
        oscTone('triangle', 523.25, 659.25, 0.22, 0.08, 0.07, 2600);
        return 0.42;
      }
      fmZap(sig.baseFreq, sig.endFreq, sig.modRate, sig.modDepth, 0.22, 0.2, 0);
      oscTone('triangle', sig.baseFreq * 1.5, sig.endFreq * 1.48, 0.16, 0.09, 0.03, 2400);
      return 0.26;
    }
  }
}

export class JuiceAudioSynth {
  private ctx: AudioContext | null = null;
  private bus: SynthBus | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private seq = 0;
  private userGestureUnlocked = false;
  public readonly recentEvents: Array<{
    type: JuiceAudioEventType;
    payload: JuiceAudioPayload;
    seq: number;
  }> = [];

  private isSilent(): boolean {
    if (typeof window === 'undefined') return true;
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && nav.webdriver) return true;
    const state = audio.getState();
    return state.muted || state.sfxVolume <= 0;
  }

  public unlockFromGesture(): boolean {
    this.userGestureUnlocked = true;
    if (this.isSilent()) return false;
    return this.ensureContext();
  }

  private ensureContext(): boolean {
    if (typeof window === 'undefined') return false;
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtx) return false;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.bus = createBusGraph(this.ctx, audio.getState().sfxVolume * 0.85);
      this.noiseBuffer = buildNoiseBuffer(this.ctx, 1.0);
    }
    if (this.ctx.state === 'suspended' && this.userGestureUnlocked) {
      this.ctx.resume().catch(() => {
        // Ignore autoplay rejection prior to gesture
      });
    }
    return this.ctx.state === 'running';
  }

  public play(eventType: JuiceAudioEventType, payload: JuiceAudioPayload = {}): boolean {
    this.seq += 1;
    this.recentEvents.push({ type: eventType, payload, seq: this.seq });
    if (this.recentEvents.length > 32) {
      this.recentEvents.shift();
    }
    if (this.isSilent()) return false;
    if (!this.userGestureUnlocked && typeof navigator !== 'undefined') {
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
        .userActivation;
      if (ua?.hasBeenActive) {
        this.userGestureUnlocked = true;
      }
    }
    if (!this.userGestureUnlocked) return false;
    if (!this.ensureContext() || !this.ctx || !this.bus || !this.noiseBuffer) return false;
    this.bus.masterGain.gain.setTargetAtTime(
      audio.getState().muted ? 0 : audio.getState().sfxVolume * 0.85,
      this.ctx.currentTime,
      0.015,
    );
    scheduleJuiceCue(
      this.ctx,
      this.bus,
      this.noiseBuffer,
      eventType,
      payload,
      this.ctx.currentTime,
      this.seq,
    );
    return true;
  }
}

export const battleJuiceAudio = new JuiceAudioSynth();
