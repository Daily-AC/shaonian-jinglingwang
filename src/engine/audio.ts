/**
 * 《少年精灵王 · 重逢版》纯 Web Audio API 温暖怀旧多曲风合成引擎
 *
 * 零外部音频依赖、无爆音 ADSR 包络、平滑淡入淡出切歌、支持静音与 BGM/SFX 独立音量。
 * 曲风严格呼应 `research/video-audio-refs.md` FFT DSP 实测档案：
 * - `splash` / `town` : ~81 BPM G/C 大调温暖抒情钢琴 + 钢片琴分解和弦（致敬玩家记忆扒带 BV1QC4y1Q7Rd）
 * - `route`           : ~100 BPM G 大调轻快马林巴 + 尼龙拨弦 + 清新长笛（致敬 11 号公路实况 BV1eR4y127zD）
 * - `hotspring`       : ~68 BPM F 大调静谧八音盒 + 轻柔风铃 + 温润流水白噪（15 号公路温泉）
 * - `battle`          : ~144 BPM A 小调热血摇滚战斗曲（失真合成主音 + 跑动贝斯 + 鼓组，致敬 BV1KSa46iE73）
 * - `boss`            : ~150 BPM D 小调史诗道馆/神兽决战曲
 * - `gym`             : ~116 BPM C 大调明快竞技进行曲
 * - `victory`         : 欢快凯旋小号短曲
 */

import { hasIslandFile } from '../data/exp1Assets.ts';
import type { BgmSource, MusicTrackId, SfxId } from '../data/types.ts';
import { getAssetCandidates, recordAssetLoadFailure, recordAssetLoadSuccess } from '../utils/assetUrl.ts';

export type FoleySfxId =
  | 'footstepWood'
  | 'footstepGrass'
  | 'footstepSand'
  | 'furnitureBounce'
  | 'alertChime'
  | 'uiHover'
  | 'uiOpen'
  | 'uiClose'
  | 'cardSnap'
  | 'hitHeavy'
  | 'ultimateCharge'
  | 'ultimateRelease'
  | 'pageTurn';

export type AnySfxId = SfxId | FoleySfxId;

/** 双源实证母带化原声 MP3 曲目映射（null 表示使用内置温暖八音盒/凯旋合成器） */
export const ORIGINAL_BGM_URLS: Record<MusicTrackId, string | null> = {
  splash: './assets/audio/bgm_piano.mp3',
  home: './assets/audio/bgm_piano.mp3',
  town: './assets/audio/bgm_overworld.mp3',
  route: './assets/audio/bgm_overworld.mp3',
  gym: './assets/audio/bgm_overworld.mp3',
  battle: './assets/audio/bgm_battle.mp3',
  boss: './assets/audio/bgm_battle.mp3',
  hotspring: null,
  victory: null,
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// MIDI 音符速查（0 / null = 休止）
const N = {
  _: 0,
  C3: 48, D3: 50, E3: 52, F3: 53, G3: 55, A3: 57, Bb3: 58, B3: 59,
  C4: 60, Cs4: 61, D4: 62, E4: 64, F4: 65, Fs4: 66, G4: 67, Gs4: 68, A4: 69, Bb4: 70, B4: 71,
  C5: 72, Cs5: 73, D5: 74, E5: 76, F5: 77, Fs5: 78, G5: 79, A5: 81, Bb5: 82, B5: 83,
  C6: 84, D6: 86, E6: 88, G6: 91,
  A2: 45, G2: 43, F2: 41, E2: 40, D2: 38, C2: 36, B2: 47, Bb2: 46,
} as const;

interface SequencerPattern {
  bpm: number;
  stepsPerBeat: number; // 2 = 八分音符, 4 = 十六分音符
  length: number;
  loop: boolean;
  onStep: (
    engine: AudioEngine,
    step: number,
    time: number,
    stepDur: number,
    bus: GainNode,
  ) => void;
}

const PATTERNS: Record<MusicTrackId, SequencerPattern> = {
  // ~81 BPM G 大调温暖怀旧抒情钢琴 + 钢片琴（I - vi - IV - V - iii - vi - ii - V）
  splash: {
    bpm: 81,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const chords: number[][] = [
        [N.G3, N.B3, N.D4, N.G4], // G
        [N.E3, N.G3, N.B3, N.E4], // Em
        [N.C3, N.E3, N.G3, N.C4], // C
        [N.D3, N.Fs4 - 12, N.A3, N.D4], // D
        [N.B2, N.D3, N.Fs4 - 12, N.B3], // Bm
        [N.E3, N.G3, N.B3, N.E4], // Em
        [N.A2, N.E3, N.A3, N.C4], // Am
        [N.D3, N.A3, N.D4, N.Fs4], // D
      ];
      const bar = Math.floor(step / 8);
      const sub = step % 8;
      const ch = chords[bar];
      // 左手柔和分解和弦
      const arpIdx = [0, 1, 2, 3, 2, 1, 2, 3][sub];
      eng.playPiano(ch[arpIdx], t, dur * 2.1, sub === 0 ? 0.22 : 0.13, bus);
      if (sub === 0) {
        eng.playWarmPad(ch[0], t, dur * 7.8, 0.06, bus);
      }

      // 右手歌唱性五声怀旧旋律（64 步 = 8 小节）
      const melody = [
        N.B4, N._, N.D5, N.E5, N.G5, N._, N.Fs5, N.D5,
        N.E5, N._, N.B4, N._, N.G4, N.A4, N.B4, N._,
        N.C5, N._, N.E5, N.D5, N.C5, N.B4, N.A4, N.G4,
        N.A4, N._, N._, N._, N.D5, N._, N._, N._,
        N.D5, N._, N.Fs5, N.E5, N.D5, N._, N.B4, N.A4,
        N.G4, N._, N.B4, N.D5, N.E5, N._, N._, N._,
        N.C5, N.D5, N.E5, N.G5, N.Fs5, N._, N.E5, N.D5,
        N.G5, N._, N._, N._, N._, N._, N.D5, N._,
      ];
      const m = melody[step];
      if (m) {
        eng.playPiano(m, t, dur * 2.6, 0.24, bus);
        if (sub === 0 || sub === 4) {
          eng.playCelesta(m + 12, t + 0.01, dur * 1.9, 0.08, bus);
        }
      }
    },
  },

  // ~76 BPM G 大调温馨小屋钢琴（柔和版）
  home: {
    bpm: 76,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      PATTERNS.splash.onStep(eng, step, t, dur, bus);
    },
  },

  // ~82 BPM C 大调阳光城镇钢琴 + 轻柔钟琴
  town: {
    bpm: 82,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const chords: number[][] = [
        [N.C3, N.G3, N.C4, N.E4], // C
        [N.G2, N.D3, N.G3, N.B3], // G
        [N.A2, N.E3, N.A3, N.C4], // Am
        [N.E3, N.G3, N.B3, N.E4], // Em
        [N.F2, N.C3, N.F3, N.A3], // F
        [N.C3, N.E3, N.G3, N.C4], // C
        [N.D3, N.A3, N.D4, N.F4], // Dm
        [N.G2, N.D3, N.G3, N.B3], // G
      ];
      const bar = Math.floor(step / 8);
      const sub = step % 8;
      const ch = chords[bar];
      const arp = [0, 1, 2, 1, 3, 2, 1, 2][sub];
      eng.playPiano(ch[arp], t, dur * 1.95, sub === 0 ? 0.2 : 0.12, bus);

      const mel = [
        N.E5, N._, N.G5, N._, N.A5, N.G5, N.E5, N.D5,
        N.D5, N._, N.B4, N._, N.G4, N._, N.B4, N.D5,
        N.C5, N._, N.E5, N._, N.G5, N.E5, N.C5, N.A4,
        N.B4, N._, N._, N._, N.E5, N._, N.D5, N._,
        N.C5, N._, N.A4, N.C5, N.F5, N._, N.E5, N.D5,
        N.E5, N._, N.C5, N._, N.G4, N._, N.C5, N.E5,
        N.F5, N._, N.E5, N.D5, N.C5, N._, N.D5, N.E5,
        N.D5, N._, N.B4, N.G4, N.G5, N._, N._, N._,
      ];
      const m = mel[step];
      if (m) {
        eng.playPiano(m, t, dur * 2.3, 0.22, bus);
        if (step % 4 === 0) {
          eng.playCelesta(m + 12, t, dur * 1.6, 0.065, bus);
        }
      }
      if (sub === 0) {
        eng.playWarmPad(ch[0] + 12, t, dur * 7.2, 0.045, bus);
      }
    },
  },

  // ~100 BPM G 大调轻快冒险马林巴 + 尼龙拨弦 + 清新长笛（致敬 11 号公路 BV1eR4y127zD）
  route: {
    bpm: 100,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const bass = [
        N.G2, N._, N.D3, N._, N.G2, N._, N.D3, N._,
        N.C3, N._, N.G2, N._, N.C3, N._, N.G2, N._,
        N.A2, N._, N.E3, N._, N.D3, N._, N.A2, N._,
        N.G2, N._, N.B2, N._, N.D3, N._, N.D2, N._,
        N.E2, N._, N.B2, N._, N.E2, N._, N.B2, N._,
        N.C3, N._, N.G2, N._, N.A2, N._, N.E3, N._,
        N.D3, N._, N.A2, N._, N.C3, N._, N.D3, N._,
        N.G2, N._, N.D3, N._, N.G2, N._, N._, N._,
      ];
      if (bass[step]) eng.playPluck(bass[step], t, dur * 1.1, 0.22, bus);

      // 跳跃马林巴
      const marimba = [
        N.G4, N.B4, N.D5, N._, N.E5, N.D5, N.B4, N.G4,
        N.E4, N.G4, N.C5, N._, N.D5, N.C5, N.G4, N.E4,
        N.A4, N.C5, N.E5, N._, N.Fs4, N.A4, N.D5, N._,
        N.B4, N.D5, N.G5, N._, N.Fs5, N.D5, N.A4, N._,
        N.G4, N.B4, N.E5, N.G5, N.Fs5, N.E5, N.B4, N._,
        N.E4, N.G4, N.C5, N.E5, N.D5, N.C5, N.A4, N._,
        N.A4, N.D5, N.Fs5, N._, N.E5, N.D5, N.C5, N.A4,
        N.B4, N.G4, N.D5, N._, N.G5, N._, N._, N._,
      ];
      if (marimba[step]) eng.playMarimba(marimba[step], t, dur * 0.9, 0.21, bus);

      // 后半段清新长笛呼应
      if (step >= 32) {
        const flute = [
          N.B5, N._, N._, N.A5, N.G5, N._, N.E5, N._,
          N.G5, N._, N._, N.E5, N.C5, N._, N.E5, N._,
          N.Fs5, N._, N.G5, N.A5, N.G5, N._, N.Fs5, N._,
          N.G5, N._, N._, N._, N._, N._, N._, N._,
        ];
        const fl = flute[step - 32];
        if (fl) eng.playFlute(fl, t, dur * 2.1, 0.11, bus);
      }

      // 轻巧沙锤点缀
      if (step % 2 === 1) {
        eng.playHat(t, 0.035, 0.03, bus);
      }
    },
  },

  // ~68 BPM F 大调静谧八音盒 + 风铃（15 号公路露天温泉）
  hotspring: {
    bpm: 68,
    stepsPerBeat: 2,
    length: 48,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const box = [
        N.A5, N._, N.F5, N.C5, N.A4, N._, N.C5, N.F5,
        N.G5, N._, N.E5, N.C5, N.G4, N._, N.C5, N.E5,
        N.F5, N._, N.D5, N.A4, N.F4, N._, N.A4, N.D5,
        N.Bb4, N._, N.D5, N.F5, N.G5, N._, N.F5, N._,
        N.A5, N._, N.G5, N.F5, N.D5, N._, N.C5, N._,
        N.C5, N.F5, N.A5, N._, N.C6, N._, N._, N._,
      ];
      if (box[step]) eng.playCelesta(box[step], t, dur * 3.2, 0.16, bus);

      if (step % 8 === 0) {
        const roots = [N.F3, N.C3, N.D3, N.Bb3 - 12, N.G3, N.F3];
        eng.playWarmPad(roots[Math.floor(step / 8)], t, dur * 7.8, 0.075, bus);
      }
      if (step % 12 === 6) {
        eng.playSteamNoise(t, dur * 4.5, 0.028, bus);
      }
    },
  },

  // ~144 BPM A 小调热血摇滚战斗曲（致敬高疑似原版战斗曲 BV1KSa46iE73）
  battle: {
    bpm: 144,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      // 紧凑摇滚鼓组
      const sub = step % 8;
      if (sub === 0 || sub === 3 || sub === 4) eng.playKick(t, 0.34, bus);
      if (sub === 2 || sub === 6) eng.playSnare(t, 0.2, bus);
      eng.playHat(t, 0.055, sub % 2 === 0 ? 0.035 : 0.02, bus);

      // 8分音符驱动贝斯（Am - F - G - Em / Am - F - G - E7）
      const bar = Math.floor(step / 8);
      const bassRoots = [N.A2, N.F2, N.G2, N.E2, N.A2, N.F2, N.D2, N.E2];
      const root = bassRoots[bar];
      eng.playRockBass(sub === 7 ? root + 2 : root, t, dur * 0.85, 0.22, bus);

      // 失真合成吉他 Power Chord 重音
      if (sub === 0 || sub === 3 || sub === 6) {
        eng.playPowerChord(root + 12, t, dur * 1.4, 0.085, bus);
      }

      // 明亮合成器 Lead 热血主旋律
      const lead = [
        N.A4, N._, N.C5, N.E5, N.A5, N._, N.G5, N.E5,
        N.F5, N._, N.E5, N.D5, N.C5, N._, N.A4, N._,
        N.G4, N.B4, N.D5, N._, N.G5, N._, N.Fs5, N.D5,
        N.E5, N._, N.D5, N.B4, N.E5, N._, N._, N._,
        N.A5, N._, N.G5, N.E5, N.C5, N.D5, N.E5, N._,
        N.F5, N.G5, N.A5, N._, N.G5, N.F5, N.E5, N._,
        N.D5, N._, N.F5, N.A5, N.G5, N._, N.F5, N.E5,
        N.Gs4 + 12, N._, N.E5, N.B4, N.E5, N._, N._, N._,
      ];
      const l = lead[step];
      if (l) {
        eng.playSynthLead(l, t, dur * 1.4, 0.16, bus);
      }
    },
  },

  // ~150 BPM D 小调史诗道馆/神兽决战曲
  boss: {
    bpm: 150,
    stepsPerBeat: 2,
    length: 64,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const sub = step % 8;
      if (sub === 0 || sub === 1 || sub === 4 || sub === 6) eng.playKick(t, 0.36, bus);
      if (sub === 2 || sub === 6) eng.playSnare(t, 0.23, bus);
      eng.playHat(t, 0.06, 0.03, bus);

      const bar = Math.floor(step / 8);
      const roots = [N.D2, N.Bb2 - 12, N.C2, N.A2, N.D2, N.F2, N.G2, N.A2];
      const r = roots[bar];
      eng.playRockBass(sub % 2 === 0 ? r : r + 12, t, dur * 0.78, 0.22, bus);
      if (sub === 0 || sub === 4) {
        eng.playPowerChord(r + 12, t, dur * 1.9, 0.1, bus);
      }

      const lead = [
        N.D5, N._, N.F5, N.A5, N.D6, N._, N.C6, N.A5,
        N.Bb5, N._, N.A5, N.G5, N.F5, N._, N.D5, N._,
        N.C5, N.E5, N.G5, N.C6, N.Bb5, N._, N.A5, N.G5,
        N.A5, N._, N.E5, N.Cs5, N.A4, N._, N._, N._,
        N.D5, N.E5, N.F5, N.G5, N.A5, N._, N.D6, N._,
        N.C6, N._, N.Bb5, N.A5, N.F5, N._, N.A5, N._,
        N.G5, N._, N.Bb5, N.A5, N.G5, N.F5, N.E5, N.D5,
        N.E5, N._, N.A5, N._, N.Cs5 + 12, N._, N._, N._,
      ];
      if (lead[step]) {
        eng.playSynthLead(lead[step], t, dur * 1.5, 0.17, bus);
        if (sub === 0) eng.playBrass(lead[step] - 12, t, dur * 2.2, 0.08, bus);
      }
    },
  },

  // ~116 BPM C 大调明快竞技/道馆进行曲
  gym: {
    bpm: 116,
    stepsPerBeat: 2,
    length: 32,
    loop: true,
    onStep(eng, step, t, dur, bus) {
      const sub = step % 8;
      if (sub === 0 || sub === 4) eng.playKick(t, 0.25, bus);
      if (sub === 2 || sub === 6) eng.playSnare(t, 0.12, bus);
      if (sub % 2 === 1) eng.playHat(t, 0.04, 0.025, bus);

      const bar = Math.floor(step / 8);
      const roots = [N.C3, N.F2, N.G2, N.C3];
      eng.playPluck(roots[bar] + (sub === 4 ? 7 : 0), t, dur * 1.1, 0.2, bus);

      const mel = [
        N.C5, N._, N.E5, N.G5, N.C6, N._, N.G5, N.E5,
        N.F5, N._, N.A5, N.G5, N.F5, N.E5, N.D5, N._,
        N.G5, N._, N.F5, N.D5, N.B4, N.D5, N.G5, N._,
        N.E5, N.G5, N.C6, N._, N._, N._, N.G5, N._,
      ];
      if (mel[step]) eng.playBrass(mel[step], t, dur * 1.5, 0.13, bus);
    },
  },

  // 欢快凯旋小号短曲（单次播放 + 循环轻尾）
  victory: {
    bpm: 132,
    stepsPerBeat: 2,
    length: 16,
    loop: false,
    onStep(eng, step, t, dur, bus) {
      const fanfare = [
        N.C5, N.E5, N.G5, N._, N.G5, N._, N.A5, N.B5,
        N.C6, N._, N._, N._, N.G5, N._, N.C6, N._,
      ];
      const harm = [
        N.C4, N.C4, N.E4, N._, N.E4, N._, N.F4, N.G4,
        N.E4, N._, N._, N._, N.E4, N._, N.E4, N._,
      ];
      if (fanfare[step]) eng.playBrass(fanfare[step], t, dur * (step === 8 || step === 14 ? 3.5 : 1.1), 0.18, bus);
      if (harm[step]) eng.playPiano(harm[step], t, dur * 2.2, 0.14, bus);
      if (step === 0 || step === 2 || step === 8 || step === 14) eng.playKick(t, 0.22, bus);
      if (step === 4 || step === 6 || step === 12) eng.playSnare(t, 0.13, bus);
    },
  },
};

const MUTE_KEY = 'snjlw_audio_muted_v1';

function readMutePreference(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private currentBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private currentTrack: MusicTrackId | null = null;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextNoteTime = 0;

  private muted = readMutePreference();
  private muteListeners = new Set<(muted: boolean) => void>();
  private bgmVolume = 0.48;
  private sfxVolume = 0.72;
  private bgmSource: BgmSource = 'original';
  private pendingTrack: MusicTrackId | null = null;

  // 原声 MP3 播放与平滑淡入淡出状态
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeHtmlUrl: string | null = null;
  private activeHtmlFade = 1;
  private activeHtmlFadeTimer: ReturnType<typeof setInterval> | null = null;
  private fadingOutAudios = new Set<{
    el: HTMLAudioElement;
    timer: ReturnType<typeof setInterval> | null;
  }>();
  private failedUrls = new Set<string>();
  private warmHtmlAudioByUrl = new Map<string, HTMLAudioElement>();
  private blobUrlBySourceUrl = new Map<string, string>();
  private blobFetchBySourceUrl = new Map<string, Promise<string | null>>();
  private warmedBgmRequested = false;
  private htmlPlayToken = 0;
  private htmlPlayAttemptId = 0;
  private htmlPlayPending = false;
  private recentSfxLog: AnySfxId[] = [];

  private canUseBlobBgmCache(): boolean {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const proto = window.location?.protocol ?? '';
    return proto === 'http:' || proto === 'https:';
  }

  /**
   * Fetch a BGM MP3 once as a normal HTTP 200 (cacheable by Qiniu CDN + SW `snjlw-media-v1`)
   * and turn it into an in-memory `blob:` URL so repeated battle/map switches never trigger
   * uncacheable HTTP 206 Range refetch storms against origin.
   */
  private ensureBlobBgmCached(targetUrl: string): Promise<string | null> {
    const existing = this.blobUrlBySourceUrl.get(targetUrl);
    if (existing) return Promise.resolve(existing);
    const inflight = this.blobFetchBySourceUrl.get(targetUrl);
    if (inflight) return inflight;
    if (!this.canUseBlobBgmCache()) return Promise.resolve(null);

    const task = (async (): Promise<string | null> => {
      try {
        const res = await fetch(targetUrl, { method: 'GET', cache: 'force-cache' });
        if (!res.ok) return null;
        const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) return null;
        const blob = await res.blob();
        if (!blob || blob.size <= 0) return null;
        const blobUrl = URL.createObjectURL(blob);
        this.blobUrlBySourceUrl.set(targetUrl, blobUrl);
        recordAssetLoadSuccess(targetUrl);
        if (
          this.bgmSource === 'original' &&
          typeof Audio !== 'undefined' &&
          this.activeHtmlUrl !== targetUrl &&
          !this.warmHtmlAudioByUrl.has(targetUrl)
        ) {
          try {
            const warmEl = new Audio(blobUrl);
            warmEl.loop = true;
            warmEl.preload = 'auto';
            warmEl.volume = 0;
            warmEl.load();
            this.warmHtmlAudioByUrl.set(targetUrl, warmEl);
          } catch {
            // Ignore warm element error; blob URL remains cached for playBgm
          }
        }
        return blobUrl;
      } catch {
        return null;
      } finally {
        this.blobFetchBySourceUrl.delete(targetUrl);
      }
    })();

    this.blobFetchBySourceUrl.set(targetUrl, task);
    return task;
  }

  // Keep the three original masters as the fallback bank. Optional island tracks
  // share the normal URL failover, including a failed download after a successful build.
  private originalTrackUrl(track: MusicTrackId): string | undefined {
    const base = ORIGINAL_BGM_URLS[track];
    if (!base || this.bgmSource !== 'original') return undefined;
    const extra = 'audio/bgm_' + track + '.mp3';
    if ((track === 'town' || track === 'route') && hasIslandFile(extra)) {
      const score = getAssetCandidates('./assets/' + extra).find(url => !this.failedUrls.has(url));
      if (score) return score;
    }
    return getAssetCandidates(base).find(url => !this.failedUrls.has(url));
  }

  /**
   * Pre-buffer high-priority BGM MP3 elements (battle / boss) silently in memory
   * after the first user gesture so wild & PVP battle music starts instantaneously (Feedback #37-1).
   */
  public prewarmBgmTracks(tracks: readonly MusicTrackId[] = ['battle', 'boss']): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    if (this.bgmSource !== 'original') return;
    for (const track of tracks) {
      const targetUrl = this.originalTrackUrl(track);
      if (!targetUrl || this.warmHtmlAudioByUrl.has(targetUrl) || this.activeHtmlUrl === targetUrl) {
        continue;
      }
      // In real browsers, fetch once via HTTP 200 -> Blob URL instead of firing uncacheable HTTP 206 Range probes.
      const cachedBlobUrl = this.blobUrlBySourceUrl.get(targetUrl);
      if (this.canUseBlobBgmCache() && !cachedBlobUrl) {
        void this.ensureBlobBgmCached(targetUrl);
        continue;
      }
      const mediaSrc = cachedBlobUrl ?? targetUrl;
      try {
        const el = new Audio(mediaSrc);
        el.loop = true;
        el.preload = 'auto';
        el.volume = 0;
        el.addEventListener(
          'error',
          () => {
            this.warmHtmlAudioByUrl.delete(targetUrl);
          },
          { once: true },
        );
        el.load();
        this.warmHtmlAudioByUrl.set(targetUrl, el);
      } catch {
        // Ignore prewarm failures gracefully
      }
    }
  }

  /** Whether browser autoplay lock is still holding back BGM or WebAudio resume. */
  public needsGestureUnlock(): boolean {
    if (this.pendingTrack !== null) return true;
    if (this.htmlPlayPending) return true;
    if (this.ctx && this.ctx.state === 'suspended') return true;
    if (
      this.activeHtmlAudio &&
      this.activeHtmlAudio.paused &&
      this.currentTrack &&
      this.bgmSource === 'original'
    ) {
      return true;
    }
    return false;
  }

  /** 在用户首次手势交互时解锁音频上下文与受限播放 */
  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (AudioCtx) {
      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
          this.masterGain = this.ctx.createGain();
          this.masterGain.gain.value = this.muted ? 0 : 1;
          this.masterGain.connect(this.ctx.destination);

          this.bgmGain = this.ctx.createGain();
          this.bgmGain.gain.value = this.bgmVolume;
          this.bgmGain.connect(this.masterGain);

          this.sfxGain = this.ctx.createGain();
          this.sfxGain.gain.value = this.sfxVolume;
          this.sfxGain.connect(this.masterGain);

          this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
        } catch {
          this.ctx = null;
        }
      }

      if (this.ctx && this.ctx.state === 'suspended') {
        try {
          const resumePromise = this.ctx.resume();
          if (resumePromise && typeof resumePromise.then === 'function') {
            void resumePromise
              .then(() => {
                if (this.pendingTrack && !this.currentTrack) {
                  const next = this.pendingTrack;
                  this.pendingTrack = null;
                  this.playBgm(next);
                }
              })
              .catch(() => {
                // 忽略自动播放恢复拒绝
              });
          }
        } catch {
          // 忽略旧版 WebView resume 同步异常
        }
      }
    }

    if (this.pendingTrack && !this.currentTrack) {
      const next = this.pendingTrack;
      this.pendingTrack = null;
      this.playBgm(next);
    } else if (
      this.activeHtmlAudio &&
      this.activeHtmlAudio.paused &&
      this.currentTrack &&
      this.bgmSource === 'original'
    ) {
      const el = this.activeHtmlAudio;
      const token = this.htmlPlayToken;
      const attemptId = ++this.htmlPlayAttemptId;
      try {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          this.htmlPlayPending = true;
          void playPromise
            .then(() => {
              if (this.activeHtmlAudio === el && attemptId === this.htmlPlayAttemptId) {
                this.htmlPlayPending = false;
                if (this.htmlPlayToken === token) {
                  if (this.activeHtmlFade <= 0.01) {
                    this.startHtmlFadeIn(el, 0.14, token);
                  } else {
                    this.syncHtmlVolume();
                  }
                }
              }
            })
            .catch(() => {
              if (this.activeHtmlAudio === el && attemptId === this.htmlPlayAttemptId) {
                this.htmlPlayPending = false;
              }
            });
        } else {
          this.htmlPlayPending = false;
          if (this.activeHtmlFade <= 0.01) {
            this.startHtmlFadeIn(el, 0.14, token);
          } else {
            this.syncHtmlVolume();
          }
        }
      } catch {
        // 忽略旧版 Safari/WebView play 同步异常
      }
    }

    if (!this.warmedBgmRequested) {
      this.warmedBgmRequested = true;
      this.prewarmBgmTracks(['battle', 'boss']);
    }

    return Boolean(this.ctx);
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 1.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  public getBgmSource(): BgmSource {
    return this.bgmSource;
  }

  /** 切换原声母带 MP3 与内置合成器 BGM（若正在播放则平滑交叉淡换） */
  public setBgmSource(source: BgmSource): void {
    if (this.bgmSource === source) return;
    this.bgmSource = source;
    const active = this.currentTrack ?? this.pendingTrack;
    if (active) {
      this.playBgmInternal(active, 0.45, true);
    }
  }

  public getState(): {
    track: MusicTrackId | null;
    muted: boolean;
    bgmVolume: number;
    sfxVolume: number;
    bgmSource: BgmSource;
  } {
    return {
      track: this.currentTrack ?? this.pendingTrack,
      muted: this.muted,
      bgmVolume: this.bgmVolume,
      sfxVolume: this.sfxVolume,
      bgmSource: this.bgmSource,
    };
  }

  private computeTargetHtmlVolume(fadeRatio: number): number {
    if (this.muted) return 0;
    return Math.max(0, Math.min(1, this.bgmVolume * fadeRatio));
  }

  private syncHtmlVolume(): void {
    if (this.activeHtmlAudio) {
      try {
        this.activeHtmlAudio.volume = this.computeTargetHtmlVolume(this.activeHtmlFade);
      } catch {
        // ignore invalid volume range
      }
    }
    if (this.muted) {
      for (const entry of this.fadingOutAudios) {
        try {
          entry.el.volume = 0;
        } catch {
          // ignore
        }
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public subscribeMute(listener: (muted: boolean) => void): () => void {
    this.muteListeners.add(listener);
    return () => {
      this.muteListeners.delete(listener);
    };
  }

  public setMuted(muted: boolean): void {
    const changed = this.muted !== muted;
    this.muted = muted;
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // Restricted storage must not prevent changing the live audio output.
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, now, 0.04);
    }
    this.syncHtmlVolume();
    if (changed) {
      for (const listener of Array.from(this.muteListeners)) {
        try {
          listener(muted);
        } catch {
          // Listener errors must never break audio state transitions.
        }
      }
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setBgmVolume(vol: number): void {
    this.bgmVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.bgmGain) {
      this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.05);
    }
    this.syncHtmlVolume();
  }

  public setSfxVolume(vol: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.03);
    }
  }

  private clearActiveHtmlFadeTimer(): void {
    if (this.activeHtmlFadeTimer !== null) {
      clearInterval(this.activeHtmlFadeTimer);
      this.activeHtmlFadeTimer = null;
    }
  }

  private disposeHtmlElement(el: HTMLAudioElement): void {
    try {
      el.onerror = null;
      el.pause();
      el.volume = 0;
      el.removeAttribute('src');
      el.load();
    } catch {
      // ignore in restricted environments
    }
  }

  private flushFadingOutHtmlAudios(): void {
    for (const entry of Array.from(this.fadingOutAudios)) {
      if (entry.timer !== null) clearInterval(entry.timer);
      this.disposeHtmlElement(entry.el);
      this.fadingOutAudios.delete(entry);
    }
  }

  private fadeOutActiveHtmlAudio(fadeSec: number): void {
    this.clearActiveHtmlFadeTimer();
    const oldEl = this.activeHtmlAudio;
    const startFade = this.activeHtmlFade;
    this.activeHtmlAudio = null;
    this.activeHtmlUrl = null;
    this.activeHtmlFade = 0;
    if (!oldEl) return;

    // 切歌频繁时立即清理更早的淡出残留，杜绝多轨重叠
    this.flushFadingOutHtmlAudios();

    if (fadeSec <= 0.03 || this.muted || oldEl.paused || startFade <= 0.01) {
      this.disposeHtmlElement(oldEl);
      return;
    }

    const totalMs = Math.max(60, Math.round(fadeSec * 1000));
    const stepMs = 25;
    let elapsed = 0;
    const entry: { el: HTMLAudioElement; timer: ReturnType<typeof setInterval> | null } = {
      el: oldEl,
      timer: null,
    };
    this.fadingOutAudios.add(entry);

    entry.timer = setInterval(() => {
      elapsed += stepMs;
      const ratio = Math.max(0, 1 - elapsed / totalMs) * startFade;
      try {
        oldEl.volume = this.computeTargetHtmlVolume(ratio);
      } catch {
        // ignore
      }
      if (elapsed >= totalMs || this.muted) {
        if (entry.timer !== null) clearInterval(entry.timer);
        this.fadingOutAudios.delete(entry);
        this.disposeHtmlElement(oldEl);
      }
    }, stepMs);
  }

  private startHtmlFadeIn(el: HTMLAudioElement, fadeSec: number, token: number): void {
    this.clearActiveHtmlFadeTimer();
    if (fadeSec <= 0.03) {
      this.activeHtmlFade = 1;
      this.syncHtmlVolume();
      return;
    }
    const startFade = this.activeHtmlFade;
    const totalMs = Math.max(80, Math.round(fadeSec * 1000));
    const stepMs = 25;
    let elapsed = 0;

    this.activeHtmlFadeTimer = setInterval(() => {
      if (token !== this.htmlPlayToken || this.activeHtmlAudio !== el) {
        this.clearActiveHtmlFadeTimer();
        return;
      }
      elapsed += stepMs;
      const p = Math.min(1, elapsed / totalMs);
      this.activeHtmlFade = startFade + (1 - startFade) * p;
      this.syncHtmlVolume();
      if (p >= 1) {
        this.clearActiveHtmlFadeTimer();
      }
    }, stepMs);
  }

  private fadeOutSynthBgm(fadeSec: number): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.ctx && this.currentBus) {
      const now = this.ctx.currentTime;
      const oldBus = this.currentBus;
      this.currentBus = null;
      const dur = Math.max(0.05, fadeSec);
      try {
        oldBus.gain.cancelScheduledValues(now);
        oldBus.gain.setValueAtTime(Math.max(0.0001, oldBus.gain.value), now);
        oldBus.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          oldBus.disconnect();
        } catch {
          // ignore
        }
      }, Math.ceil((dur + 0.12) * 1000));
    }
  }

  private startSynthBgm(track: MusicTrackId, fadeSec: number): void {
    if (!this.unlock() || !this.ctx || !this.bgmGain) {
      this.currentTrack = null;
      this.pendingTrack = track;
      return;
    }
    if (this.ctx.state === 'suspended') {
      this.pendingTrack = track;
    }

    const now = this.ctx.currentTime;
    const dur = Math.max(0.05, fadeSec);
    this.fadeOutSynthBgm(dur);

    const newBus = this.ctx.createGain();
    newBus.gain.setValueAtTime(0.0001, now);
    newBus.gain.exponentialRampToValueAtTime(1.0, now + dur);
    newBus.connect(this.bgmGain);
    this.currentBus = newBus;
    this.currentTrack = track;
    this.step = 0;
    this.nextNoteTime = now + 0.05;

    const pattern = PATTERNS[track];
    const stepDur = 60 / pattern.bpm / pattern.stepsPerBeat;

    this.timerId = setInterval(() => {
      if (!this.ctx || this.currentTrack !== track || this.currentBus !== newBus) return;
      if (this.ctx.state !== 'running') return;
      const horizon = this.ctx.currentTime + 0.14;
      while (this.nextNoteTime < horizon) {
        if (this.step >= pattern.length) {
          if (pattern.loop) {
            this.step = 0;
          } else {
            if (this.timerId !== null) {
              clearInterval(this.timerId);
              this.timerId = null;
            }
            return;
          }
        }
        pattern.onStep(this, this.step, this.nextNoteTime, stepDur, newBus);
        this.nextNoteTime += stepDur;
        this.step += 1;
      }
    }, 35);
  }

  /** Defer BGM download until first user gesture so cold Splash boot downloads zero MP3 files. */
  public queueBgmUntilGesture(track: MusicTrackId): void {
    if (this.currentTrack === track) return;
    if (this.warmedBgmRequested) {
      this.playBgm(track);
      return;
    }
    this.pendingTrack = track;
  }

  /** 平滑淡入淡出切换 BGM 曲风（优先播放原声母带 MP3，失败自动无感回退合成器） */
  public playBgm(track: MusicTrackId, fadeSec = 0.45): void {
    this.playBgmInternal(track, fadeSec, false);
  }

  private playBgmInternal(track: MusicTrackId, fadeSec: number, force: boolean): void {
    if (!force && this.currentTrack === track) return;
    if (!force && !this.currentTrack && this.pendingTrack === track && typeof window === 'undefined') {
      return;
    }

    const targetUrl = this.originalTrackUrl(track) ?? null;
    const canUseHtmlAudio =
      Boolean(targetUrl) &&
      typeof window !== 'undefined' &&
      typeof Audio !== 'undefined' &&
      !this.failedUrls.has(targetUrl!);

    if (canUseHtmlAudio && targetUrl) {
      const token = ++this.htmlPlayToken;
      // The same element can serve several scenes. Replace its error handler
      // so a late stream failure resumes the current scene's score.
      const watchPlayback = (el: HTMLAudioElement) => {
        el.onerror = () => this.handleHtmlPlayError(el.error, targetUrl, track, fadeSec, token, el);
      };

      // 同源文件无缝衔接（如 town ↔ route ↔ gym、splash ↔ home、battle ↔ boss）
      if (this.activeHtmlAudio && this.activeHtmlUrl === targetUrl && !this.activeHtmlAudio.error) {
        this.fadeOutSynthBgm(fadeSec);
        this.currentTrack = track;
        this.pendingTrack = null;
        watchPlayback(this.activeHtmlAudio);
        if (this.activeHtmlAudio.paused) {
          const el = this.activeHtmlAudio;
          const attemptId = ++this.htmlPlayAttemptId;
          try {
            const playPromise = el.play();
            if (playPromise && typeof playPromise.then === 'function') {
              this.htmlPlayPending = true;
              void playPromise
                .then(() => {
                  if (this.activeHtmlAudio === el && attemptId === this.htmlPlayAttemptId) {
                    this.htmlPlayPending = false;
                    recordAssetLoadSuccess(targetUrl);
                    if (token === this.htmlPlayToken) {
                      this.startHtmlFadeIn(el, fadeSec, token);
                    }
                  }
                })
                .catch((err: unknown) => {
                  if (this.activeHtmlAudio === el && attemptId === this.htmlPlayAttemptId) {
                    this.htmlPlayPending = false;
                    this.handleHtmlPlayError(err, targetUrl, this.currentTrack ?? track, fadeSec, this.htmlPlayToken, el);
                  }
                });
            } else {
              this.htmlPlayPending = false;
              recordAssetLoadSuccess(targetUrl);
              this.startHtmlFadeIn(el, fadeSec, token);
            }
          } catch (err: unknown) {
            this.htmlPlayPending = false;
            this.handleHtmlPlayError(err, targetUrl, track, fadeSec, token, el);
          }
        } else {
          // Element is already playing seamlessly on the same source URL: if playback has
          // progressed (or wasn't awaiting an unresolved play() promise), clear any stale pending flag.
          if (this.activeHtmlAudio.currentTime > 0 || this.activeHtmlAudio.readyState >= 2) {
            this.htmlPlayPending = false;
          }
          this.startHtmlFadeIn(this.activeHtmlAudio, Math.min(fadeSec, 0.25), token);
        }
        return;
      }

      this.fadeOutSynthBgm(fadeSec);
      this.fadeOutActiveHtmlAudio(fadeSec);

      if (this.canUseBlobBgmCache() && !this.blobUrlBySourceUrl.has(targetUrl)) {
        void this.ensureBlobBgmCached(targetUrl);
      }

      let el: HTMLAudioElement;
      const warmedEl = this.warmHtmlAudioByUrl.get(targetUrl);
      const isWarmReady = Boolean(warmedEl && !warmedEl.error && warmedEl.readyState >= 1);
      if (isWarmReady && warmedEl) {
        this.warmHtmlAudioByUrl.delete(targetUrl);
        el = warmedEl;
        el.loop = true;
        el.volume = 0;
        try {
          el.currentTime = 0;
        } catch {
          // Ignore seek errors on streaming sources
        }
      } else {
        try {
          const mediaSrc = this.blobUrlBySourceUrl.get(targetUrl) ?? targetUrl;
          el = new Audio(mediaSrc);
          el.loop = true;
          el.preload = 'auto';
          el.volume = 0;
        } catch {
          this.failedUrls.add(targetUrl);
          this.startSynthBgm(track, fadeSec);
          return;
        }
      }
      const effectiveFadeSec =
        isWarmReady && (track === 'battle' || track === 'boss')
          ? Math.min(fadeSec, 0.14)
          : fadeSec;

      this.activeHtmlAudio = el;
      this.activeHtmlUrl = targetUrl;
      this.activeHtmlFade = 0;
      this.currentTrack = track;
      this.pendingTrack = null;

      // Re-warm battle/boss tracks whenever returning to non-battle BGM so Battle #2+
      // launches immediately instead of cold-fetching the MP3 again (Feedback #37-1).
      if (this.warmedBgmRequested && track !== 'battle' && track !== 'boss') {
        this.prewarmBgmTracks(['battle', 'boss']);
      }

      watchPlayback(el);

      const attemptId = ++this.htmlPlayAttemptId;
      try {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          this.htmlPlayPending = true;
          void playPromise
            .then(() => {
              if (this.activeHtmlAudio !== el) {
                this.disposeHtmlElement(el);
                return;
              }
              if (attemptId !== this.htmlPlayAttemptId) return;
              // Even if a same-URL scene transition bumped htmlPlayToken while this promise was
              // in flight, el is still the active playing element — clear htmlPlayPending now.
              this.htmlPlayPending = false;
              recordAssetLoadSuccess(targetUrl);
              if (token !== this.htmlPlayToken) return;
              this.startHtmlFadeIn(el, effectiveFadeSec, token);
            })
            .catch((err: unknown) => {
              if (this.activeHtmlAudio === el && attemptId === this.htmlPlayAttemptId) {
                this.htmlPlayPending = false;
                this.handleHtmlPlayError(err, targetUrl, this.currentTrack ?? track, fadeSec, this.htmlPlayToken, el);
              }
            });
        } else {
          this.htmlPlayPending = false;
          this.startHtmlFadeIn(el, effectiveFadeSec, token);
        }
      } catch (err: unknown) {
        this.htmlPlayPending = false;
        this.handleHtmlPlayError(err, targetUrl, track, fadeSec, token, el);
      }
      return;
    }

    // 合成器路径（hotspring / victory / synth 模式 / Node 无浏览器环境 / MP3 失败兜底）
    this.htmlPlayToken += 1;
    this.htmlPlayPending = false;
    this.pendingTrack = null;
    this.fadeOutActiveHtmlAudio(fadeSec);
    this.startSynthBgm(track, fadeSec);
  }

  private handleHtmlPlayError(
    err: unknown,
    url: string,
    track: MusicTrackId,
    fadeSec: number,
    token: number,
    el: HTMLAudioElement,
  ): void {
    if (token !== this.htmlPlayToken || this.activeHtmlAudio !== el) return;
    const name =
      typeof err === 'object' && err !== null && 'name' in err
        ? String((err as { name?: unknown }).name)
        : '';
    if (name === 'AbortError') return;
    if (name === 'NotAllowedError') {
      // 等待首次用户点击 unlock() 后恢复原声播放；确保元素回到 paused 状态以便下次手势重新调用 play()
      try {
        el.pause();
      } catch {
        // ignore
      }
      this.pendingTrack = track;
      this.currentTrack = null;
      return;
    }
    this.failedUrls.add(url);
    recordAssetLoadFailure(url);
    this.clearActiveHtmlFadeTimer();
    this.activeHtmlAudio = null;
    this.activeHtmlUrl = null;
    this.activeHtmlFade = 0;
    this.disposeHtmlElement(el);
    if (this.originalTrackUrl(track)) {
      this.playBgmInternal(track, Math.min(fadeSec, 0.25), true);
      return;
    }
    this.startSynthBgm(track, Math.min(fadeSec, 0.35));
  }

  public stopBgm(fadeSec = 0.35): void {
    this.htmlPlayToken += 1;
    this.htmlPlayPending = false;
    this.pendingTrack = null;
    this.currentTrack = null;
    this.fadeOutActiveHtmlAudio(fadeSec);
    this.fadeOutSynthBgm(fadeSec);
  }

  // ==================== 乐器音色合成（内部公开给 Pattern 使用） ====================

  public playPiano(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, t);
    osc2.frequency.setValueAtTime(freq * 2, t);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(4800, freq * 6), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.8), t + dur);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(vol * 0.35, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const g2 = this.ctx.createGain();
    g2.gain.value = 0.28;

    osc1.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);
    filter.connect(g);
    g.connect(dest);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.03);
    osc2.stop(t + dur + 0.03);
  }

  public playCelesta(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  public playWarmPad(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.value = 650;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.4, dur * 0.25));
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.04);
  }

  public playMarimba(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public playPluck(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 5, t);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.4, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public playFlute(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  public playRockBass(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(720, t);
    filter.frequency.exponentialRampToValueAtTime(220, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public playPowerChord(rootMidi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    for (const semi of [0, 7]) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(rootMidi + semi), t);
      filter.type = 'bandpass';
      filter.frequency.value = 1150;
      filter.Q.value = 0.8;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  public playSynthLead(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t);
    // 保留 2010s Flash 质感：~5.5kHz 顺滑低通，不刺耳
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, t);
    filter.frequency.exponentialRampToValueAtTime(1400, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(vol * 0.45, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public playBrass(midi: number, t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const freq = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.linearRampToValueAtTime(2600, t + 0.045);
    filter.frequency.exponentialRampToValueAtTime(1100, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  public playKick(t: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.09);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + 0.15);
  }

  public playSnare(t: number, vol: number, dest: AudioNode): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + 0.12);
  }

  public playHat(t: number, vol: number, dur: number, dest: AudioNode): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  public playSteamNoise(t: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    filter.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  // ==================== 22 种清脆 Flash 时代音效 ====================

  private tone(
    type: OscillatorType,
    fStart: number,
    fEnd: number,
    dur: number,
    vol: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, t);
    if (fEnd !== fStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** A glass-bell partial and its octave, on the player's normal effects bus. */
  public playChime(note: 0 | 1 | 2): void {
    if (this.muted || !this.unlock() || !this.sfxGain) return;
    const hz = [523.25, 659.25, 783.99][note];
    this.tone('sine', hz, hz, 0.65, 0.16);
    this.tone('sine', hz * 2.003, hz * 2, 0.4, 0.045);
    this.tone('triangle', hz * 3, hz * 3, 0.18, 0.015);
  }

  public getRecentSfx(): readonly AnySfxId[] {
    return this.recentSfxLog;
  }

  public playSfx(id: AnySfxId): void {
    this.recentSfxLog.push(id);
    if (this.recentSfxLog.length > 32) {
      this.recentSfxLog.shift();
    }
    if (this.muted) return;
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    switch (id) {
      case 'click':
        this.tone('triangle', 760, 1080, 0.065, 0.22);
        break;
      case 'hover':
        this.tone('sine', 960, 1140, 0.035, 0.08);
        break;
      case 'step':
        this.playHat(now, 0.06, 0.028, this.sfxGain);
        break;
      case 'warp':
        this.tone('sine', 340, 1240, 0.28, 0.2);
        this.tone('triangle', 520, 1580, 0.26, 0.14, 0.05);
        break;
      case 'dialogue':
        this.tone('triangle', 620, 680, 0.04, 0.12);
        break;
      case 'attack':
        this.tone('sawtooth', 420, 140, 0.14, 0.2);
        this.playSnare(now, 0.14, this.sfxGain);
        break;
      case 'hit':
        this.playKick(now, 0.42, this.sfxGain);
        this.playSnare(now + 0.01, 0.25, this.sfxGain);
        break;
      case 'crit':
        this.playKick(now, 0.5, this.sfxGain);
        this.playSnare(now, 0.32, this.sfxGain);
        this.tone('square', 880, 1760, 0.12, 0.2);
        this.tone('square', 1320, 2200, 0.16, 0.18, 0.06);
        break;
      case 'superEffective':
        this.playKick(now, 0.48, this.sfxGain);
        this.tone('sawtooth', 520, 1040, 0.12, 0.22);
        this.tone('sawtooth', 780, 1560, 0.18, 0.2, 0.07);
        break;
      case 'immune':
        // 固定 1 点伤害的清脆“叮咚挡下”提示音
        this.tone('triangle', 320, 260, 0.09, 0.2);
        this.tone('sine', 240, 190, 0.12, 0.16, 0.06);
        break;
      case 'buff':
        [523, 659, 784, 1046].forEach((f, i) =>
          this.tone('triangle', f, f * 1.04, 0.11, 0.17, i * 0.05),
        );
        break;
      case 'heal':
        [587, 740, 880, 1175].forEach((f, i) =>
          this.tone('sine', f, f, 0.18, 0.18, i * 0.065),
        );
        break;
      case 'ballThrow':
        this.tone('sine', 300, 920, 0.2, 0.2);
        this.tone('triangle', 920, 520, 0.16, 0.14, 0.16);
        break;
      case 'ballShake':
        this.tone('triangle', 260, 380, 0.09, 0.2);
        this.tone('triangle', 380, 240, 0.09, 0.14, 0.09);
        break;
      case 'catchSuccess':
        [523, 659, 784, 1046, 1318].forEach((f, i) =>
          this.tone('triangle', f, f, i === 4 ? 0.42 : 0.11, 0.22, i * 0.08),
        );
        break;
      case 'levelUp':
        [440, 554, 659, 880, 1108].forEach((f, i) =>
          this.tone('triangle', f, f, i === 4 ? 0.35 : 0.09, 0.22, i * 0.06),
        );
        break;
      case 'evolve':
        [392, 494, 587, 784, 988, 1175, 1568].forEach((f, i) => {
          this.tone('triangle', f, f * 1.02, 0.22, 0.18, i * 0.085);
          this.tone('sine', f * 0.5, f * 0.5, 0.28, 0.12, i * 0.085);
        });
        break;
      case 'badge':
        [523, 659, 784, 1046, 988, 1046, 1318].forEach((f, i) =>
          this.tone('sawtooth', f, f, i === 6 ? 0.48 : 0.1, 0.13, i * 0.08),
        );
        break;
      case 'coin':
        this.tone('sine', 1175, 1175, 0.07, 0.2);
        this.tone('sine', 1568, 1568, 0.18, 0.2, 0.06);
        break;
      case 'rouletteTick':
        this.tone('square', 920, 680, 0.028, 0.11);
        break;
      case 'rouletteWin':
        [659, 784, 988, 1318, 1568].forEach((f, i) =>
          this.tone('triangle', f, f, 0.18, 0.2, i * 0.07),
        );
        break;
      case 'splashDuck':
        // 15 号公路温泉小黄鸭软萌“嘎嘎”+水花！
        this.tone('triangle', 680, 940, 0.075, 0.2);
        this.tone('triangle', 840, 620, 0.085, 0.18, 0.085);
        this.playSteamNoise(now, 0.24, 0.09, this.sfxGain);
        break;
      case 'healMachine': {
        // 精灵治疗仪标志性 5 音符温暖叮咚（C5-E5-G5-B5-C6 + 柔光泛音）
        const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
        notes.forEach((f, i) => {
          const delay = i * 0.125;
          const dur = i === 4 ? 0.48 : 0.22;
          this.tone('sine', f, f, dur, 0.24, delay);
          this.tone('triangle', f * 2, f * 2, dur * 0.65, 0.07, delay + 0.008);
        });
        break;
      }
      case 'ballOpen':
        // 精灵球机械开盖咔哒 + 能量光束嗡鸣
        this.playHat(now, 0.18, 0.025, this.sfxGain);
        this.tone('square', 1240, 520, 0.045, 0.14);
        this.tone('sine', 280, 980, 0.26, 0.2, 0.04);
        this.tone('triangle', 420, 1460, 0.24, 0.12, 0.05);
        break;
      case 'turnBanner':
        // 「轮到你啦！」锐利金属划屏音
        this.playHat(now, 0.16, 0.075, this.sfxGain);
        this.tone('triangle', 420, 1420, 0.09, 0.18);
        this.tone('sine', 880, 1318.5, 0.14, 0.17, 0.045);
        this.tone('sine', 1318.5, 1760, 0.16, 0.11, 0.085);
        break;
      case 'hitstopBoom':
        // 重击 / 暴击低频冲击波
        this.tone('sine', 148, 30, 0.24, 0.56);
        this.tone('triangle', 220, 48, 0.16, 0.32);
        this.playSnare(now + 0.008, 0.34, this.sfxGain);
        this.tone('sawtooth', 92, 36, 0.18, 0.16, 0.01);
        break;
      case 'heartPop':
        // 点击跟随精灵冒红心俏皮啵啵声
        this.tone('sine', 490, 1180, 0.095, 0.22);
        this.tone('triangle', 820, 1560, 0.085, 0.14, 0.065);
        this.tone('sine', 1318.5, 1760, 0.11, 0.11, 0.11);
        break;
      case 'questUnlock': {
        // 新功能解锁清脆风铃和弦（C5-E5-G5-B5-D6-G6）
        const bells = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
        bells.forEach((f, i) => {
          const delay = i * 0.065;
          const dur = i >= 4 ? 0.42 : 0.26;
          this.tone('sine', f, f * 1.004, dur, 0.16, delay);
          this.tone('triangle', f * 2, f * 2, dur * 0.55, 0.055, delay + 0.01);
        });
        break;
      }
      case 'errorBuzz':
        // 不可用/拒绝操作短促低音提示
        this.tone('sawtooth', 195, 165, 0.075, 0.16);
        this.tone('square', 150, 125, 0.11, 0.14, 0.07);
        break;
      case 'pickupSweep': {
        // 猎命暂存箱一键拾取清亮上行连扫
        const sweep = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
        sweep.forEach((f, i) => {
          this.tone('triangle', f, f * 1.06, 0.095, 0.16, i * 0.035);
          this.tone('sine', f * 2, f * 2, 0.07, 0.05, i * 0.035);
        });
        break;
      }
      case 'pageFlip':
        // 《趣丸时报》/图鉴清脆翻纸沙沙声
        this.playHat(now, 0.14, 0.06, this.sfxGain);
        this.playSteamNoise(now + 0.01, 0.11, 0.11, this.sfxGain);
        this.tone('triangle', 480, 740, 0.055, 0.08, 0.02);
        break;
      case 'shutterWipe':
        // 切图/开战快门刷屏转场音
        this.playSnare(now, 0.2, this.sfxGain);
        this.tone('sawtooth', 620, 140, 0.14, 0.16);
        this.tone('triangle', 220, 980, 0.12, 0.14, 0.06);
        break;
      case 'victoryFanfare': {
        // 道馆/传说凯旋号角短奏（C5-E5-G5-C6 + 铜管和声）
        const notes = [
          { f: 523.25, d: 0.12, t: 0 },
          { f: 659.25, d: 0.12, t: 0.09 },
          { f: 783.99, d: 0.12, t: 0.18 },
          { f: 1046.5, d: 0.22, t: 0.27 },
          { f: 987.77, d: 0.1, t: 0.44 },
          { f: 1046.5, d: 0.52, t: 0.53 },
        ];
        for (const n of notes) {
          this.tone('sawtooth', n.f, n.f, n.d, 0.12, n.t);
          this.tone('triangle', n.f * 0.5, n.f * 0.5, n.d * 1.1, 0.13, n.t);
        }
        this.playKick(now, 0.28, this.sfxGain);
        this.playKick(now + 0.27, 0.28, this.sfxGain);
        this.playKick(now + 0.53, 0.34, this.sfxGain);
        break;
      }
      case 'footstepWood': {
        // Warm hollow timber step tap
        this.tone('triangle', 185, 92, 0.045, 0.14);
        if (this.noiseBuffer) {
          const src = this.ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 640;
          bp.Q.value = 1.8;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.08, now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
          src.connect(bp);
          bp.connect(g);
          g.connect(this.sfxGain);
          src.start(now);
          src.stop(now + 0.05);
        }
        break;
      }
      case 'footstepGrass': {
        // Soft sunlit meadow grass rustle
        if (this.noiseBuffer) {
          const src = this.ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2400, now);
          bp.frequency.exponentialRampToValueAtTime(3600, now + 0.055);
          bp.Q.value = 1.4;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.11, now + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
          src.connect(bp);
          bp.connect(g);
          g.connect(this.sfxGain);
          src.start(now);
          src.stop(now + 0.075);
        }
        this.tone('sine', 420, 310, 0.032, 0.04);
        break;
      }
      case 'footstepSand': {
        // Warm sandy trail crunch
        if (this.noiseBuffer) {
          const src = this.ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1380;
          bp.Q.value = 1.1;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.1, now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
          src.connect(bp);
          bp.connect(g);
          g.connect(this.sfxGain);
          src.start(now);
          src.stop(now + 0.065);
        }
        this.tone('triangle', 145, 78, 0.04, 0.09);
        break;
      }
      case 'furnitureBounce':
        this.tone('triangle', 330, 620, 0.085, 0.16);
        this.tone('sine', 620, 460, 0.09, 0.12, 0.045);
        break;
      case 'alertChime':
        this.tone('sine', 880, 920, 0.065, 0.16);
        this.tone('sine', 1318.5, 1340, 0.12, 0.15, 0.045);
        break;
      case 'uiHover':
        this.tone('sine', 920, 1140, 0.028, 0.065);
        break;
      case 'uiOpen':
        this.tone('triangle', 392, 587.33, 0.085, 0.16);
        this.tone('sine', 783.99, 880, 0.11, 0.14, 0.035);
        break;
      case 'uiClose':
        this.tone('triangle', 523.25, 329.63, 0.085, 0.14);
        this.tone('sine', 392, 261.63, 0.08, 0.09, 0.025);
        break;
      case 'cardSnap':
        this.tone('triangle', 660, 990, 0.045, 0.15);
        this.playHat(now, 0.035, 0.018, this.sfxGain);
        break;
      case 'hitHeavy':
        this.playKick(now, 0.52, this.sfxGain);
        this.playSnare(now + 0.012, 0.3, this.sfxGain);
        this.tone('sawtooth', 124, 42, 0.16, 0.22);
        break;
      case 'ultimateCharge':
        this.tone('sine', 260, 1040, 0.34, 0.2);
        this.tone('triangle', 520, 1560, 0.32, 0.15, 0.02);
        [784, 987.77, 1174.66].forEach((f, i) =>
          this.tone('sine', f, f * 1.03, 0.18, 0.1, 0.08 + i * 0.055),
        );
        break;
      case 'ultimateRelease':
        this.playKick(now, 0.58, this.sfxGain);
        this.playSnare(now + 0.01, 0.36, this.sfxGain);
        this.tone('sawtooth', 220, 52, 0.26, 0.28);
        this.tone('triangle', 880, 1760, 0.22, 0.2, 0.03);
        this.tone('sine', 1318.5, 2093, 0.24, 0.16, 0.06);
        break;
      case 'pageTurn':
        this.playHat(now, 0.12, 0.05, this.sfxGain);
        this.playSteamNoise(now + 0.008, 0.09, 0.1, this.sfxGain);
        this.tone('triangle', 460, 720, 0.05, 0.09, 0.015);
        break;
    }
  }
}

/** 全局单例音频引擎，供任意 UI 组件直接导入调用 */
export const audio = new AudioEngine();
