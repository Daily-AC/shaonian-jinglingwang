/**
 * Clean-Room V2 Reusable 2D Rigging & Physics3 Animation Engine (`rig2d.ts`).
 *
 * Drives Nano Banana 3 pixel-locked native-RGBA decomposed character & monster rigs
 * at true 60 FPS inside PixiJS v8 using:
 *   - Unified hierarchical Forward Kinematics (`root -> torso -> head -> ears / mane`,
 *     `torso -> arms / legs / tail`) so joints never detach at any speed or tilt
 *   - Coupled damped spring-pendulum physics (`Physics3` style) reacting continuously
 *     to real locomotion velocity, turns, stride bounce & braking inertia
 *   - Live PixiJS v8 `MeshPlane` S-wave vertex deformation for streaming flames,
 *     flowing hair, scarves & tails (root vertex locked 0px; tip whips organically)
 *
 * Shared cleanly across Overworld, Home, and future Battle Stage animations.
 */

import { Container, MeshPlane, Sprite, type Texture } from 'pixi.js';
import { loadV2Texture } from './pixiApp.ts';

export interface Rig2DRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Rig2DPoint {
  readonly x: number;
  readonly y: number;
}

export interface Rig2DMeshWaveSpec {
  readonly cols: number;
  readonly rows: number;
  /** Direction from attached root toward flowing tip in canonical right-facing space */
  readonly flowDir: 'left' | 'right' | 'up' | 'down';
  /** Base idle transverse wave amplitude in master 512px coordinates */
  readonly ampPx: number;
  /** Spatial wave cycles along part length */
  readonly freq: number;
  /** Temporal wave angular speed (rad/s) */
  readonly speed: number;
}

export interface Rig2DSpringSpec {
  readonly stiffness: number;
  readonly damping: number;
  readonly inertiaWeight: number;
  readonly bounceWeight: number;
  readonly maxRad: number;
}

export interface Rig2DPartSpec {
  readonly id: string;
  readonly path: string;
  readonly parent: string | null;
  readonly zIndex: number;
  readonly rect: Rig2DRect;
  readonly pivot: Rig2DPoint;
  readonly meshWave?: Rig2DMeshWaveSpec;
  readonly spring?: Rig2DSpringSpec;
}

export type Rig2DLocomotionStyle = 'biped_human' | 'agile_fire_rabbit';

export interface Rig2DManifest {
  readonly id: string;
  readonly masterSize: number;
  readonly feet: Rig2DPoint;
  readonly visibleHeight: number;
  readonly groundContactWidth: number;
  readonly locomotion: Rig2DLocomotionStyle;
  readonly parts: readonly Rig2DPartSpec[];
}

interface SpringState {
  angle: number;
  vel: number;
}

interface MeshWaveRuntime {
  plane: MeshPlane;
  basePositions: Float32Array;
  spec: Rig2DMeshWaveSpec;
  width: number;
  height: number;
}

interface PartRuntime {
  spec: Rig2DPartSpec;
  node: Container;
  mesh?: MeshWaveRuntime;
  spring?: SpringState;
  restLocalX: number;
  restLocalY: number;
}

export interface Rig2DInstance {
  /** Attach directly into any PixiJS actor Container; origin (0, 0) sits at exact feet contact point */
  readonly container: Container;
  readonly manifest: Rig2DManifest;
  readonly targetHeight: number;
  /** Feed current locomotion state every tick (velocity in logical px/s) */
  update: (params: {
    dt: number;
    elapsed: number;
    vx: number;
    vy: number;
    facingLeft: boolean;
    reducedMotion: boolean;
  }) => void;
  /** Live optical head crown offset relative to feet origin (0, 0), mirroring smoothly with facing */
  getHeadAnchor: () => { x: number; topY: number };
  /** Optional expressive celebration / happy hop impulse */
  triggerBounce: (strength?: number) => void;
  destroy: () => void;
}

const manifestCache = new Map<string, Promise<Rig2DManifest | null>>();

export async function loadRig2DManifest(manifestPath: string): Promise<Rig2DManifest | null> {
  const existing = manifestCache.get(manifestPath);
  if (existing) return existing;

  const p = (async () => {
    try {
      const res = await fetch(manifestPath);
      if (!res.ok) return null;
      return (await res.json()) as Rig2DManifest;
    } catch {
      return null;
    }
  })();

  manifestCache.set(manifestPath, p);
  return p;
}

export async function prewarmRig2D(manifestPath: string): Promise<void> {
  const manifest = await loadRig2DManifest(manifestPath);
  if (!manifest) return;
  await Promise.all(manifest.parts.map((part) => loadV2Texture(part.path)));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function stepSpring(
  st: SpringState,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
  maxRad: number,
): number {
  const acc = (target - st.angle) * stiffness - st.vel * damping;
  st.vel += acc * dt;
  st.angle = clamp(st.angle + st.vel * dt, -maxRad, maxRad);
  return st.angle;
}

/**
 * Instantiate a live 60 FPS rigged 2D puppet from a pixel-locked NB3 rig manifest.
 * Origin `(0, 0)` of `instance.container` aligns optically to the character's feet center.
 */
export async function createRig2DInstance(
  manifestPath: string,
  targetVisibleHeight: number,
): Promise<Rig2DInstance | null> {
  const manifest = await loadRig2DManifest(manifestPath);
  if (!manifest) return null;

  const textures = await Promise.all(manifest.parts.map((part) => loadV2Texture(part.path)));
  if (textures.some((t) => !t)) return null;

  const root = new Container();
  const flipWrap = new Container();
  // Exact scale from master visibleHeight -> stage targetVisibleHeight
  const baseScale = targetVisibleHeight / Math.max(1, manifest.visibleHeight);
  flipWrap.scale.set(baseScale, baseScale);
  root.addChild(flipWrap);

  // Inner motion container translates relative to feet origin (0, 0)
  const motionRoot = new Container();
  motionRoot.sortableChildren = true;
  flipWrap.addChild(motionRoot);

  const partMap = new Map<string, PartRuntime>();
  const specById = new Map<string, Rig2DPartSpec>();
  for (const spec of manifest.parts) {
    specById.set(spec.id, spec);
  }

  // Pass 1: build every part node & visual (Sprite or MeshPlane)
  for (let i = 0; i < manifest.parts.length; i += 1) {
    const spec = manifest.parts[i]!;
    const tex = textures[i] as Texture;

    const node = new Container();
    node.zIndex = spec.zIndex;

    // Offset visual inside `node` so `node` origin sits at exact master `spec.pivot`
    const drawOffsetX = spec.rect.x - spec.pivot.x;
    const drawOffsetY = spec.rect.y - spec.pivot.y;

    let meshRuntime: MeshWaveRuntime | undefined;

    if (spec.meshWave) {
      const plane = new MeshPlane({
        texture: tex,
        verticesX: spec.meshWave.cols,
        verticesY: spec.meshWave.rows,
      });
      plane.position.set(drawOffsetX, drawOffsetY);
      // Scale mesh if source texture is 2x master resolution
      const sx = spec.rect.w / Math.max(1, tex.width);
      const sy = spec.rect.h / Math.max(1, tex.height);
      plane.scale.set(sx, sy);
      node.addChild(plane);

      const posAttr = plane.geometry.getAttribute('aPosition');
      const basePositions = new Float32Array(posAttr.buffer.data as Float32Array);
      meshRuntime = {
        plane,
        basePositions,
        spec: spec.meshWave,
        width: Math.max(1, tex.width),
        height: Math.max(1, tex.height),
      };
    } else {
      const sp = new Sprite(tex);
      sp.position.set(drawOffsetX, drawOffsetY);
      sp.width = spec.rect.w;
      sp.height = spec.rect.h;
      node.addChild(sp);
    }

    const parentSpec = spec.parent ? specById.get(spec.parent) : undefined;
    const restLocalX = parentSpec
      ? spec.pivot.x - parentSpec.pivot.x
      : spec.pivot.x - manifest.feet.x;
    const restLocalY = parentSpec
      ? spec.pivot.y - parentSpec.pivot.y
      : spec.pivot.y - manifest.feet.y;

    node.position.set(restLocalX, restLocalY);

    partMap.set(spec.id, {
      spec,
      node,
      mesh: meshRuntime,
      spring: spec.spring ? { angle: 0, vel: 0 } : undefined,
      restLocalX,
      restLocalY,
    });
  }

  // Pass 2: assemble flat-zIndex visual stage OR hierarchical FK!
  // WAIT: PixiJS `sortableChildren` sorts siblings inside the SAME parent container.
  // Because `tail_flame` (z=0), `arm_back` (z=2), `leg_back` (z=3), `torso` (z=4),
  // `leg_front` (z=5), `arm_front` (z=6), `head` (z=8) interleave z-order around `torso`,
  // we compute exact 2D Forward Kinematics world transforms in master space and apply them
  // cleanly to each sibling in `motionRoot` so BOTH 100% unified FK attachment AND exact
  // back-to-front zIndex layering work with zero compromise!
  for (const rt of partMap.values()) {
    motionRoot.addChild(rt.node);
  }

  // Topological order for FK evaluation (parents before children)
  const topoOrder: PartRuntime[] = [];
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    const rt = partMap.get(id);
    if (!rt) return;
    if (rt.spec.parent && partMap.has(rt.spec.parent)) {
      visit(rt.spec.parent);
    }
    visited.add(id);
    topoOrder.push(rt);
  };
  for (const spec of manifest.parts) visit(spec.id);

  // Compute canonical head optical center & crown top directly from `head` part rect in rig manifest
  const headSpec = specById.get('head');
  const canonicalHeadCenterX = headSpec
    ? headSpec.rect.x + headSpec.rect.w * 0.5
    : manifest.feet.x;
  const canonicalHeadTopY = headSpec ? headSpec.rect.y : manifest.feet.y - manifest.visibleHeight;
  const headOffsetXBase = (canonicalHeadCenterX - manifest.feet.x) * baseScale;
  const headTopYBase = (canonicalHeadTopY - manifest.feet.y) * baseScale;

  // Runtime locomotion smoothing state
  let gaitPhase = 0;
  let speedBlend = 0;
  let prevVx = 0;
  let prevFacingSign = 1;
  let facingScaleX = 1;
  let impulseBounce = 0;
  let impulseVel = 0;
  let destroyed = false;

  const localAngles = new Map<string, number>();
  const localOffsetX = new Map<string, number>();
  const localOffsetY = new Map<string, number>();
  const localScaleX = new Map<string, number>();
  const localScaleY = new Map<string, number>();

  const worldX = new Map<string, number>();
  const worldY = new Map<string, number>();
  const worldRot = new Map<string, number>();

  const updateMeshWave = (
    mesh: MeshWaveRuntime,
    elapsed: number,
    speedNorm: number,
    dragFactor: number,
    reducedMotion: boolean,
  ): void => {
    const posAttr = mesh.plane.geometry.getAttribute('aPosition');
    const data = posAttr.buffer.data as Float32Array;
    const base = mesh.basePositions;
    const { flowDir, ampPx, freq, speed } = mesh.spec;
    const w = mesh.width;
    const h = mesh.height;

    // Scale amplitude into texture local coordinate space
    const texScale = w / Math.max(1, mesh.plane.scale.x * w || w);
    const effAmp = reducedMotion
      ? 0
      : ampPx * (1 + speedNorm * 0.72) * (1 / Math.max(0.2, mesh.plane.scale.y || 1));
    const effSpeed = speed * (1 + speedNorm * 0.65);

    for (let i = 0; i < data.length; i += 2) {
      const bx = base[i]!;
      const by = base[i + 1]!;
      let u: number;
      if (flowDir === 'left') u = 1 - bx / w;
      else if (flowDir === 'right') u = bx / w;
      else if (flowDir === 'up') u = 1 - by / h;
      else u = by / h;

      u = clamp(u, 0, 1);
      // Quadratic root lock: u=0 stays 100.0% welded to the body, tip u=1 flows fluidly!
      const envelope = u * u;
      const wave = Math.sin(elapsed * effSpeed - u * freq * Math.PI * 2) * effAmp * envelope;
      const secondary =
        Math.cos(elapsed * effSpeed * 1.47 - u * freq * 3.1) * effAmp * 0.28 * envelope;

      if (flowDir === 'left' || flowDir === 'right') {
        const stretchSign = flowDir === 'left' ? -1 : 1;
        data[i] = bx + stretchSign * (speedNorm * 12 * envelope + secondary * 0.25) * texScale;
        data[i + 1] = by + wave + dragFactor * 12 * envelope * texScale;
      } else {
        data[i] = bx + wave + dragFactor * 12 * envelope * texScale;
        data[i + 1] = by + secondary * 0.25;
      }
    }
    posAttr.buffer.update();
  };

  return {
    container: root,
    manifest,
    targetHeight: targetVisibleHeight,
    getHeadAnchor: () => ({
      x: facingScaleX * headOffsetXBase,
      topY: headTopYBase,
    }),
    triggerBounce: (strength = 1) => {
      impulseVel = 180 * strength;
    },
    update: ({ dt, elapsed, vx, vy, facingLeft, reducedMotion }) => {
      if (destroyed) return;
      const safeDt = Math.min(0.05, Math.max(0.001, dt));
      const speedMag = Math.hypot(vx, vy);
      const targetSpeedNorm = clamp(speedMag / 190, 0, 1.15);
      speedBlend += (targetSpeedNorm - speedBlend) * Math.min(1, safeDt * 12);

      // Smooth turn-around flip scale so flipping never looks like a jarring teleport snap
      const targetFacing = facingLeft ? -1 : 1;
      const turnImpulse = targetFacing !== prevFacingSign ? (targetFacing - prevFacingSign) * 0.45 : 0;
      prevFacingSign = targetFacing;
      facingScaleX += (targetFacing - facingScaleX) * Math.min(1, safeDt * 22);
      // Prevent near-zero squash width during flip crossover
      const safeFlipX =
        Math.abs(facingScaleX) < 0.15 ? (facingScaleX >= 0 ? 0.15 : -0.15) : facingScaleX;
      flipWrap.scale.set(safeFlipX * baseScale, baseScale);

      // Horizontal acceleration in local facing coordinates (positive = accelerating forward)
      const signedVx = vx * targetFacing;
      const accelLocal = clamp((signedVx - prevVx) / Math.max(0.016, safeDt) / 900, -1.2, 1.2);
      prevVx = signedVx;

      // Celebration / tap bounce spring
      if (Math.abs(impulseBounce) > 0.05 || Math.abs(impulseVel) > 0.05) {
        const bAcc = -impulseBounce * 210 - impulseVel * 14;
        impulseVel += bAcc * safeDt;
        impulseBounce += impulseVel * safeDt;
        if (impulseBounce < 0) {
          impulseBounce = 0;
          impulseVel *= -0.25;
        }
      }

      // Advance walk/run gait cycle proportional to ground speed
      const gaitFreq = manifest.locomotion === 'agile_fire_rabbit' ? 11.8 : 10.6;
      if (!reducedMotion && speedBlend > 0.04) {
        gaitPhase += safeDt * gaitFreq * (0.45 + 0.65 * speedBlend);
      } else if (speedBlend <= 0.04) {
        // Settle gait phase smoothly toward nearest rest zero
        const mod = gaitPhase % (Math.PI * 2);
        if (Math.abs(mod) > 0.02) {
          gaitPhase -= mod * Math.min(1, safeDt * 10);
        }
      }

      const strideSin = reducedMotion ? 0 : Math.sin(gaitPhase);
      const strideCos = reducedMotion ? 0 : Math.cos(gaitPhase);
      const stepLift = reducedMotion ? 0 : Math.abs(Math.sin(gaitPhase));
      const breath = reducedMotion ? 0 : Math.sin(elapsed * 2.55);
      const breath2 = reducedMotion ? 0 : Math.sin(elapsed * 2.55 - 0.85);

      // Clear local pose tables
      localAngles.clear();
      localOffsetX.clear();
      localOffsetY.clear();
      localScaleX.clear();
      localScaleY.clear();

      const isRabbit = manifest.locomotion === 'agile_fire_rabbit';

      // 1. Torso / Body Root motion (forward lean + realistic double-beat gait bounce + breath)
      const bodyBouncePx = isRabbit
        ? stepLift * 18 * speedBlend + breath * 2.4 * (1 - speedBlend * 0.6) + impulseBounce * 0.25
        : stepLift * 11 * speedBlend + breath * 1.8 * (1 - speedBlend * 0.6) + impulseBounce * 0.22;
      const bodyLeanRad = reducedMotion
        ? 0
        : (isRabbit ? 0.14 : 0.065) * speedBlend + strideCos * (isRabbit ? 0.04 : 0.025) * speedBlend;
      const squashY = reducedMotion
        ? 1
        : 1 + breath * 0.016 * (1 - speedBlend * 0.5) + (stepLift - 0.5) * 0.048 * speedBlend;
      const squashX = 1 / Math.sqrt(Math.max(0.85, squashY));

      localAngles.set('torso', bodyLeanRad);
      localOffsetY.set('torso', -bodyBouncePx);
      localScaleX.set('torso', squashX);
      localScaleY.set('torso', squashY);

      // 2. Legs (opposite-phase energetic stride + knee-tuck vertical lift on forward swing)
      const legAmp = isRabbit ? 0.46 : 0.39;
      const legFrontRot = reducedMotion ? 0 : strideSin * legAmp * speedBlend;
      const legBackRot = reducedMotion ? 0 : -strideSin * legAmp * speedBlend;
      const legFrontLift = reducedMotion ? 0 : Math.max(0, strideCos) * (isRabbit ? 12 : 8) * speedBlend;
      const legBackLift = reducedMotion ? 0 : Math.max(0, -strideCos) * (isRabbit ? 12 : 8) * speedBlend;

      localAngles.set('leg_front', legFrontRot);
      localOffsetY.set('leg_front', -legFrontLift);
      localAngles.set('leg_back', legBackRot);
      localOffsetY.set('leg_back', -legBackLift);

      // 3. Arms (counter-phase natural swing opposite same-side leg + lively idle micro-sway!)
      if (isRabbit) {
        localAngles.set(
          'arm_front',
          reducedMotion ? 0 : -strideSin * 0.44 * speedBlend - 0.12 * speedBlend + breath2 * 0.04,
        );
        localAngles.set(
          'arm_back',
          reducedMotion ? 0 : strideSin * 0.44 * speedBlend + 0.14 * speedBlend - breath2 * 0.04,
        );
      } else {
        // Boy: near left arm swings naturally; raised right cheering arm drops slightly into runner pump when walking!
        localAngles.set(
          'arm_front',
          reducedMotion ? 0 : -strideSin * 0.46 * speedBlend + breath2 * 0.035,
        );
        localAngles.set(
          'arm_back',
          reducedMotion
            ? 0
            : 0.32 * speedBlend + strideSin * 0.42 * speedBlend + breath * 0.045 * (1 - speedBlend),
        );
      }

      // 4. Head (counter-balances torso lean slightly + playful bob + idle curiosity tilt)
      const headRot = reducedMotion
        ? 0
        : -bodyLeanRad * 0.45 + breath2 * 0.028 * (1 - speedBlend * 0.5) + strideCos * 0.032 * speedBlend;
      localAngles.set('head', headRot);
      localOffsetY.set('head', reducedMotion ? 0 : -breath2 * 1.4);

      // 5. Physics3 Coupled Spring Pendulums (ears, flame tail, flame mane, scarves!)
      const bounceDeriv = reducedMotion ? 0 : strideCos * speedBlend;
      for (const rt of topoOrder) {
        if (!rt.spring || !rt.spec.spring) continue;
        const sp = rt.spec.spring;
        const idleFlutter =
          rt.spec.id.includes('tail') || rt.spec.id.includes('mane')
            ? Math.sin(elapsed * 3.4 + (rt.spec.id.includes('mane') ? 1.2 : 0)) * 0.075
            : Math.sin(elapsed * 2.55 + (rt.spec.id.includes('back') ? 0.55 : 0)) * 0.035;

        const targetAngle = reducedMotion
          ? 0
          : -sp.inertiaWeight * (speedBlend * 0.32 + accelLocal * 0.25 + turnImpulse) +
            sp.bounceWeight * bounceDeriv * 0.28 +
            idleFlutter;

        const solved = stepSpring(
          rt.spring,
          targetAngle,
          sp.stiffness,
          sp.damping,
          safeDt,
          sp.maxRad,
        );
        localAngles.set(rt.spec.id, (localAngles.get(rt.spec.id) ?? 0) + solved);
      }

      // 6. Unified Forward Kinematics pass: evaluate exact world (x, y, rot) in master 512px space
      for (const rt of topoOrder) {
        const id = rt.spec.id;
        const lRot = localAngles.get(id) ?? 0;
        const lOffX = localOffsetX.get(id) ?? 0;
        const lOffY = localOffsetY.get(id) ?? 0;
        const lSx = localScaleX.get(id) ?? 1;
        const lSy = localScaleY.get(id) ?? 1;

        const parentId = rt.spec.parent;
        if (parentId && worldX.has(parentId)) {
          const px = worldX.get(parentId)!;
          const py = worldY.get(parentId)!;
          const pRot = worldRot.get(parentId)!;
          const pSx = localScaleX.get(parentId) ?? 1;
          const pSy = localScaleY.get(parentId) ?? 1;
          const cos = Math.cos(pRot);
          const sin = Math.sin(pRot);
          const rx = (rt.restLocalX + lOffX) * pSx;
          const ry = (rt.restLocalY + lOffY) * pSy;
          const wx = px + rx * cos - ry * sin;
          const wy = py + rx * sin + ry * cos;
          const wRot = pRot + lRot;

          worldX.set(id, wx);
          worldY.set(id, wy);
          worldRot.set(id, wRot);

          rt.node.position.set(wx, wy);
          rt.node.rotation = wRot;
          rt.node.scale.set(lSx, lSy);
        } else {
          const wx = rt.restLocalX + lOffX;
          const wy = rt.restLocalY + lOffY;
          worldX.set(id, wx);
          worldY.set(id, wy);
          worldRot.set(id, lRot);

          rt.node.position.set(wx, wy);
          rt.node.rotation = lRot;
          rt.node.scale.set(lSx, lSy);
        }

        // 7. Live 60 FPS MeshPlane wave deformation for blazing flames & hair ribbons
        if (rt.mesh) {
          const dragFactor = clamp(speedBlend * 0.45 + accelLocal * 0.3, -0.5, 0.85);
          updateMeshWave(rt.mesh, elapsed, speedBlend, dragFactor, reducedMotion);
        }
      }
    },
    destroy: () => {
      destroyed = true;
      root.destroy({ children: true });
    },
  };
}
