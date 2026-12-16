/**
 * Wave 2B P0 Battle Juice Kernel (`src/v2/battle/battleJuice.ts`)
 *
 * Pure, dependency-free game-feel controller aligned with `juice-gamefeel`:
 * - Decoupled real-time (`realDtMs`) and simulation-time (`simDtMs = realDtMs * simTimeScale`)
 * - Generational Hitstop (`hitStopId`) with <= 150ms hard cap so rapid hits never lock time
 * - True Trauma² / Trauma³ camera shake with multi-frequency irrational sine waves & exact (0,0,0) rest
 * - WCAG 2.3.1 photosensitive flash limiter (strictly <= 3 bright full-screen flashes per 1000ms)
 * - 6-tier damage/crit/combo visual ladder (pure GPU tint, zero per-digit ColorMatrixFilter)
 * - Pre-allocated SoA TypedArray particle pool (fixed capacity, zero per-hit allocations)
 */

export const MAX_JUICE_PARTICLES = 256;

export interface DamageTierSpec {
  readonly id: 0 | 1 | 2 | 3 | 4 | 5;
  readonly key: 'weak' | 'normal' | 'strong' | 'crit' | 'overdrive' | 'megacrit';
  readonly stamp: string;
  readonly minMult: number;
  readonly scale: number;
  readonly trauma: number;
  readonly hitstopMs: number;
  readonly particles: number;
  readonly flashAlpha: number;
  readonly tintHex: number;
  readonly colorCss: string;
  readonly strokeCss: string;
}

export const DAMAGE_TIERS: readonly DamageTierSpec[] = [
  {
    id: 0,
    key: 'weak',
    stamp: '微弱',
    minMult: 0,
    scale: 0.78,
    trauma: 0.08,
    hitstopMs: 0,
    particles: 6,
    flashAlpha: 0,
    tintHex: 0x93c5fd,
    colorCss: '#93C5FD',
    strokeCss: '#0F2547',
  },
  {
    id: 1,
    key: 'normal',
    stamp: '',
    minMult: 0.9,
    scale: 1.0,
    trauma: 0.24,
    hitstopMs: 36,
    particles: 16,
    flashAlpha: 0,
    tintHex: 0xffffff,
    colorCss: '#FFFFFF',
    strokeCss: '#231206',
  },
  {
    id: 2,
    key: 'strong',
    stamp: '克制',
    minMult: 2,
    scale: 1.28,
    trauma: 0.44,
    hitstopMs: 56,
    particles: 28,
    flashAlpha: 0.22,
    tintHex: 0xfde047,
    colorCss: '#FDE047',
    strokeCss: '#451203',
  },
  {
    id: 3,
    key: 'crit',
    stamp: '暴击',
    minMult: 4,
    scale: 1.48,
    trauma: 0.68,
    hitstopMs: 88,
    particles: 44,
    flashAlpha: 0.34,
    tintHex: 0xffb319,
    colorCss: '#FFE03D',
    strokeCss: '#2B0802',
  },
  {
    id: 4,
    key: 'overdrive',
    stamp: '狂暴',
    minMult: 10,
    scale: 1.68,
    trauma: 0.86,
    hitstopMs: 112,
    particles: 68,
    flashAlpha: 0.44,
    tintHex: 0xf0abfc,
    colorCss: '#F0ABFC',
    strokeCss: '#2E0747',
  },
  {
    id: 5,
    key: 'megacrit',
    stamp: '超爆',
    minMult: 100,
    scale: 1.92,
    trauma: 1.0,
    hitstopMs: 138,
    particles: 96,
    flashAlpha: 0.56,
    tintHex: 0xfffbeb,
    colorCss: '#FFFBEB',
    strokeCss: '#4A044E',
  },
] as const;

export function resolveDamageTier(opts: {
  tag: 'strong' | 'weak' | 'immune' | 'normal';
  isCrit: boolean;
  isUltimate?: boolean;
  multiplier?: number;
  comboCount?: number;
}): DamageTierSpec {
  const mult = opts.multiplier ?? 1;
  if (mult >= 100) return DAMAGE_TIERS[5]!;
  if (mult >= 10 || (opts.isCrit && opts.tag === 'strong' && (opts.comboCount ?? 1) >= 4)) {
    return DAMAGE_TIERS[4]!;
  }
  if (opts.isCrit || mult >= 4) return DAMAGE_TIERS[3]!;
  if (opts.tag === 'strong' || opts.isUltimate || mult >= 2) return DAMAGE_TIERS[2]!;
  if (opts.tag === 'weak' || opts.tag === 'immune' || mult < 0.8) return DAMAGE_TIERS[0]!;
  return DAMAGE_TIERS[1]!;
}

export interface FlashDecision {
  allowed: boolean;
  alpha: number;
  mode: 'flash' | 'vignette' | 'tint';
  clamped: boolean;
}

/** WCAG 2.3.1 photosensitive guard: <= maxPerSec bright full-screen flashes per 1000ms window. */
export class WcagFlashGuard {
  public readonly maxPerSec: number;
  private readonly ring = new Float64Array(16);
  private head = 0;
  private size = 0;
  public clampedCount = 0;

  constructor(maxPerSec = 3) {
    this.maxPerSec = Math.max(1, Math.min(3, Math.floor(maxPerSec)));
  }

  public reset(): void {
    this.head = 0;
    this.size = 0;
    this.clampedCount = 0;
  }

  public countInWindow(nowMs: number): number {
    let count = 0;
    for (let i = 0; i < this.size; i += 1) {
      const idx = (this.head - 1 - i + 16) & 15;
      if (nowMs - this.ring[idx]! <= 1000) {
        count += 1;
      }
    }
    return count;
  }

  public requestFlash(nowMs: number, requestedAlpha: number, reduceFlash: boolean): FlashDecision {
    if (reduceFlash) {
      return {
        allowed: false,
        alpha: Math.min(0.12, Math.max(0, requestedAlpha) * 0.25),
        mode: 'tint',
        clamped: false,
      };
    }
    if (requestedAlpha < 0.25) {
      return { allowed: true, alpha: Math.max(0, requestedAlpha), mode: 'tint', clamped: false };
    }
    if (this.countInWindow(nowMs) >= this.maxPerSec) {
      this.clampedCount += 1;
      return { allowed: false, alpha: 0.12, mode: 'vignette', clamped: true };
    }
    this.ring[this.head] = nowMs;
    this.head = (this.head + 1) & 15;
    if (this.size < 16) this.size += 1;
    return { allowed: true, alpha: Math.min(0.68, requestedAlpha), mode: 'flash', clamped: false };
  }
}

export interface BattleJuiceFrameState {
  realDtMs: number;
  simDtMs: number;
  simTimeScale: number;
  hitStopActive: boolean;
  hitStopId: number;
  trauma: number;
  cameraX: number;
  cameraY: number;
  cameraRoll: number;
  flashAlpha: number;
  flashColor: number;
  flashMode: 'flash' | 'vignette' | 'tint';
  activeParticles: number;
}

export interface BattleJuiceOptions {
  shakeStrength?: number;
  reduceFlash?: boolean;
  reduceMotion?: boolean;
  maxOffsetX?: number;
  maxOffsetY?: number;
  maxRollRad?: number;
  traumaDecay?: number;
}

/** Pre-allocated SoA TypedArray particle pool (zero per-hit GC allocations). */
export class SoAParticlePool {
  public readonly capacity: number;
  public readonly active: Uint8Array;
  public readonly blendAdd: Uint8Array;
  public readonly colorHex: Uint32Array;
  public readonly x: Float32Array;
  public readonly y: Float32Array;
  public readonly vx: Float32Array;
  public readonly vy: Float32Array;
  public readonly ay: Float32Array;
  public readonly drag: Float32Array;
  public readonly scaleX: Float32Array;
  public readonly scaleY: Float32Array;
  public readonly rot: Float32Array;
  public readonly life: Float32Array;
  public readonly maxLife: Float32Array;
  public activeCount = 0;
  public totalSpawned = 0;
  private cursor = 0;

  constructor(capacity = MAX_JUICE_PARTICLES) {
    this.capacity = Math.max(16, Math.floor(capacity));
    this.active = new Uint8Array(this.capacity);
    this.blendAdd = new Uint8Array(this.capacity);
    this.colorHex = new Uint32Array(this.capacity);
    this.x = new Float32Array(this.capacity);
    this.y = new Float32Array(this.capacity);
    this.vx = new Float32Array(this.capacity);
    this.vy = new Float32Array(this.capacity);
    this.ay = new Float32Array(this.capacity);
    this.drag = new Float32Array(this.capacity);
    this.scaleX = new Float32Array(this.capacity);
    this.scaleY = new Float32Array(this.capacity);
    this.rot = new Float32Array(this.capacity);
    this.life = new Float32Array(this.capacity);
    this.maxLife = new Float32Array(this.capacity);
  }

  public clear(): void {
    this.active.fill(0);
    this.activeCount = 0;
  }

  public spawnBurst(opts: {
    x: number;
    y: number;
    count: number;
    spread: number;
    coreColor: number;
    midColor: number;
    additive?: boolean;
    inward?: boolean;
    gravity?: number;
  }): number {
    const n = Math.max(0, Math.min(this.capacity, Math.floor(opts.count)));
    const add = opts.additive ? 1 : 0;
    const inward = Boolean(opts.inward);
    const gravity = opts.gravity ?? -35;
    let spawned = 0;

    for (let i = 0; i < n; i += 1) {
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      if (this.active[slot] === 0) {
        this.activeCount += 1;
      }
      const angle = (Math.PI * 2 * i) / Math.max(1, n) + ((i * 19) % 10) * 0.04;
      const dist = opts.spread * (0.48 + ((i * 37) % 10) / 14);
      const dur = 0.34 + (i % 4) * 0.055;
      const speed = dist / dur;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);

      this.active[slot] = 1;
      this.blendAdd[slot] = add;
      this.colorHex[slot] = i % 2 === 0 ? opts.coreColor : opts.midColor;
      this.x[slot] = inward ? opts.x + dx * dist : opts.x;
      this.y[slot] = inward ? opts.y + dy * dist * 0.85 : opts.y;
      this.vx[slot] = inward ? -dx * speed : dx * speed;
      this.vy[slot] = inward ? -dy * speed * 0.85 : dy * speed - 36;
      this.ay[slot] = inward ? 0 : gravity;
      this.drag[slot] = inward ? 0.98 : 0.92;
      this.scaleX[slot] = 0.85 + (i % 4) * 0.25;
      this.scaleY[slot] = 0.4 + (i % 3) * 0.14;
      this.rot[slot] = angle;
      this.life[slot] = 0;
      this.maxLife[slot] = dur;
      this.totalSpawned += 1;
      spawned += 1;
    }
    return spawned;
  }

  public update(simDtSec: number): void {
    if (simDtSec <= 0 || this.activeCount === 0) return;
    let live = 0;
    const cap = this.capacity;
    for (let i = 0; i < cap; i += 1) {
      if (this.active[i] === 0) continue;
      const nextLife = this.life[i]! + simDtSec;
      const maxL = this.maxLife[i]!;
      if (nextLife >= maxL) {
        this.active[i] = 0;
        continue;
      }
      this.life[i] = nextLife;
      const dragPow = Math.pow(this.drag[i]!, simDtSec * 60);
      const nvx = this.vx[i]! * dragPow;
      const nvy = (this.vy[i]! + this.ay[i]! * simDtSec) * dragPow;
      this.vx[i] = nvx;
      this.vy[i] = nvy;
      this.x[i] = this.x[i]! + nvx * simDtSec;
      this.y[i] = this.y[i]! + nvy * simDtSec;
      live += 1;
    }
    this.activeCount = live;
  }
}

/** Unified real-time/sim-time Battle Juice runtime controller. */
export class BattleJuiceController {
  public readonly flashGuard = new WcagFlashGuard(3);
  public readonly particles: SoAParticlePool;

  private realTimeMs = 0;
  private simTimeScale = 1.0;
  private hitStopId = 0;
  private hitStopRemainingMs = 0;
  private hitStopSlowScale = 1.0;
  private hitStopCooldownMs = 0;

  private trauma = 0;
  private shakePower: 2 | 3 = 2;
  private shakeClock = 0;
  private cameraX = 0;
  private cameraY = 0;
  private cameraRoll = 0;

  private flashAlpha = 0;
  private flashColor = 0xffffff;
  private flashMode: 'flash' | 'vignette' | 'tint' = 'flash';

  private shakeStrength: number;
  private reduceFlash: boolean;
  private reduceMotion: boolean;
  private readonly maxOffsetX: number;
  private readonly maxOffsetY: number;
  private readonly maxRollRad: number;
  private readonly traumaDecay: number;

  public comboCount = 0;
  private comboTimerMs = 0;

  private readonly frameState: BattleJuiceFrameState = {
    realDtMs: 0,
    simDtMs: 0,
    simTimeScale: 1,
    hitStopActive: false,
    hitStopId: 0,
    trauma: 0,
    cameraX: 0,
    cameraY: 0,
    cameraRoll: 0,
    flashAlpha: 0,
    flashColor: 0xffffff,
    flashMode: 'flash',
    activeParticles: 0,
  };

  constructor(opts: BattleJuiceOptions = {}, particleCapacity = MAX_JUICE_PARTICLES) {
    this.particles = new SoAParticlePool(particleCapacity);
    this.shakeStrength = opts.shakeStrength ?? 0.85;
    this.reduceFlash = Boolean(opts.reduceFlash);
    this.reduceMotion = Boolean(opts.reduceMotion);
    this.maxOffsetX = opts.maxOffsetX ?? 16;
    this.maxOffsetY = opts.maxOffsetY ?? 11;
    this.maxRollRad = opts.maxRollRad ?? 0.032;
    this.traumaDecay = opts.traumaDecay ?? 1.65;
  }

  public setAccessibility(opts: {
    shakeStrength?: number;
    reduceFlash?: boolean;
    reduceMotion?: boolean;
  }): void {
    if (opts.shakeStrength !== undefined) {
      this.shakeStrength = Math.max(0, Math.min(1, opts.shakeStrength));
    }
    if (opts.reduceFlash !== undefined) {
      this.reduceFlash = Boolean(opts.reduceFlash);
    }
    if (opts.reduceMotion !== undefined) {
      this.reduceMotion = Boolean(opts.reduceMotion);
      if (this.reduceMotion) {
        this.trauma = 0;
        this.cameraX = 0;
        this.cameraY = 0;
        this.cameraRoll = 0;
      }
    }
  }

  public reset(): void {
    this.simTimeScale = 1.0;
    this.hitStopRemainingMs = 0;
    this.hitStopCooldownMs = 0;
    this.trauma = 0;
    this.cameraX = 0;
    this.cameraY = 0;
    this.cameraRoll = 0;
    this.flashAlpha = 0;
    this.comboCount = 0;
    this.comboTimerMs = 0;
    this.flashGuard.reset();
    this.particles.clear();
  }

  public getSimTimeScale(): number {
    return this.simTimeScale;
  }

  public getHitStopId(): number {
    return this.hitStopId;
  }

  /**
   * Generational hitstop: hard-capped at 150ms, overlapping calls transfer ownership
   * to the newest generation so `simTimeScale` always recovers cleanly to `1.0`.
   */
  public triggerHitstop(durationMs: number, slowScale = 0.04): number {
    if (this.reduceMotion || durationMs <= 0) return 0;
    const clampedMs = Math.max(16, Math.min(150, durationMs));
    const safeScale = Math.max(0.02, Math.min(0.5, slowScale));

    if (this.hitStopCooldownMs > 0 && this.hitStopRemainingMs > 0) {
      this.hitStopId += 1;
      this.hitStopRemainingMs = Math.min(150, Math.max(this.hitStopRemainingMs, clampedMs));
      this.hitStopSlowScale = Math.min(this.hitStopSlowScale, safeScale);
      this.simTimeScale = this.hitStopSlowScale;
      return this.hitStopId;
    }

    this.hitStopId += 1;
    this.hitStopRemainingMs = clampedMs;
    this.hitStopSlowScale = safeScale;
    this.simTimeScale = safeScale;
    this.hitStopCooldownMs = clampedMs + 35;
    return this.hitStopId;
  }

  public addTrauma(amount: number, cubic = false): void {
    if (this.reduceMotion || this.shakeStrength <= 0 || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
    if (cubic) {
      this.shakePower = 3;
    } else if (this.trauma < 0.85) {
      this.shakePower = 2;
    }
  }

  public triggerFlash(requestedAlpha: number, colorHex = 0xffffff): FlashDecision {
    const decision = this.flashGuard.requestFlash(
      this.realTimeMs,
      requestedAlpha,
      this.reduceFlash || this.reduceMotion,
    );
    if (decision.alpha > this.flashAlpha) {
      this.flashAlpha = decision.alpha;
      this.flashColor = colorHex;
      this.flashMode = decision.mode;
    }
    return decision;
  }

  public registerHit(opts: {
    tag: 'strong' | 'weak' | 'immune' | 'normal';
    isCrit: boolean;
    isUltimate?: boolean;
    multiplier?: number;
    impactX?: number;
    impactY?: number;
    coreColor?: number;
    midColor?: number;
    additive?: boolean;
    particleScale?: number;
    gentle?: boolean;
  }): DamageTierSpec {
    this.comboCount = Math.min(99, this.comboCount + 1);
    this.comboTimerMs = 3600;

    const tier = resolveDamageTier({
      tag: opts.tag,
      isCrit: opts.isCrit,
      isUltimate: opts.isUltimate,
      multiplier: opts.multiplier,
      comboCount: this.comboCount,
    });

    if (!opts.gentle) {
      if (tier.hitstopMs > 0) {
        this.triggerHitstop(tier.hitstopMs, tier.id >= 3 ? 0.03 : 0.06);
      }
      this.addTrauma(tier.trauma * 0.72, tier.id >= 5);
      if (tier.flashAlpha > 0) {
        this.triggerFlash(tier.flashAlpha, opts.coreColor ?? tier.tintHex);
      }
    } else {
      this.addTrauma(0.08, false);
    }

    if (opts.impactX !== undefined && opts.impactY !== undefined) {
      const scale = opts.particleScale ?? 1;
      const count = Math.max(4, Math.round(tier.particles * scale));
      this.particles.spawnBurst({
        x: opts.impactX,
        y: opts.impactY,
        count,
        spread: tier.id >= 3 ? 190 : 145,
        coreColor: opts.coreColor ?? 0xffffff,
        midColor: opts.midColor ?? tier.tintHex,
        additive: opts.additive ?? true,
      });
    }

    return tier;
  }

  public update(rawRealDtMs: number): BattleJuiceFrameState {
    const realDtMs = Math.max(0, Math.min(50, Number.isFinite(rawRealDtMs) ? rawRealDtMs : 16.67));
    const realDtSec = realDtMs / 1000;
    this.realTimeMs += realDtMs;

    // 1. Generational Hitstop countdown in real time (never freezes recovery!)
    if (this.hitStopCooldownMs > 0) {
      this.hitStopCooldownMs = Math.max(0, this.hitStopCooldownMs - realDtMs);
    }
    if (this.hitStopRemainingMs > 0) {
      this.hitStopRemainingMs = Math.max(0, this.hitStopRemainingMs - realDtMs);
      if (this.hitStopRemainingMs === 0) {
        this.simTimeScale = 1.0;
      } else {
        this.simTimeScale = this.hitStopSlowScale;
      }
    } else {
      this.simTimeScale = 1.0;
    }

    // 2. True Trauma² / Trauma³ camera shake in real time -> exact (0,0,0) convergence
    if (this.trauma > 0 && !this.reduceMotion && this.shakeStrength > 0) {
      this.trauma = Math.max(0, this.trauma - this.traumaDecay * realDtSec);
      this.shakeClock += realDtSec * 36;
      const shake = Math.pow(this.trauma, this.shakePower) * this.shakeStrength;
      if (shake < 0.0005 || this.trauma === 0) {
        this.trauma = 0;
        this.cameraX = 0;
        this.cameraY = 0;
        this.cameraRoll = 0;
      } else {
        const t = this.shakeClock;
        const nx = 0.62 * Math.sin(1.73 * t) + 0.38 * Math.cos(2.91 * t + 0.7);
        const ny = 0.62 * Math.cos(2.17 * t + 0.4) + 0.38 * Math.sin(3.41 * t);
        const nr = 0.7 * Math.sin(1.37 * t + 1.1) + 0.3 * Math.cos(2.63 * t);
        this.cameraX = nx * this.maxOffsetX * shake;
        this.cameraY = ny * this.maxOffsetY * shake;
        this.cameraRoll = nr * this.maxRollRad * shake;
      }
    } else {
      this.cameraX = 0;
      this.cameraY = 0;
      this.cameraRoll = 0;
    }

    // 3. Flash decay in real time
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - 4.4 * realDtSec);
    }

    // 4. Combo timer decay in real time
    if (this.comboTimerMs > 0) {
      this.comboTimerMs = Math.max(0, this.comboTimerMs - realDtMs);
      if (this.comboTimerMs === 0) {
        this.comboCount = 0;
      }
    }

    // 5. Simulation-domain particle update (slows during hitstop!)
    const simDtMs = realDtMs * this.simTimeScale;
    this.particles.update(simDtMs / 1000);

    const out = this.frameState;
    out.realDtMs = realDtMs;
    out.simDtMs = simDtMs;
    out.simTimeScale = this.simTimeScale;
    out.hitStopActive = this.hitStopRemainingMs > 0;
    out.hitStopId = this.hitStopId;
    out.trauma = this.trauma;
    out.cameraX = this.cameraX;
    out.cameraY = this.cameraY;
    out.cameraRoll = this.cameraRoll;
    out.flashAlpha = this.flashAlpha;
    out.flashColor = this.flashColor;
    out.flashMode = this.flashMode;
    out.activeParticles = this.particles.activeCount;
    return out;
  }
}
