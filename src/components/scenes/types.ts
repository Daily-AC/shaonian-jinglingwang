export interface SceneWildEntity {
  id: string;
  speciesId: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: 'left' | 'right';
  isShiny: boolean;
  level: number;
  phase: number;
}

export interface SceneRenderContext {
  ctx: CanvasRenderingContext2D; // transform currently in 1280x720 HD space (scaled by renderDpr)
  time: number;
  dt: number;
  playerX: number; // world 960x560 coords
  playerY: number;
  playerMoving: boolean;
  hoverKind: string | null;
  hoverId: string | null;
  bgImg: HTMLImageElement | null;
  tutorialStep: number;
  captureGuideSpeciesId?: string;
  wilds: SceneWildEntity[];
}

export interface SceneHooks {
  drawBackgroundAndLight(rc: SceneRenderContext): void;
  drawForegroundAtmosphere(rc: SceneRenderContext): void;
  drawWildUnderlay?(
    rc: SceneRenderContext,
    w: SceneRenderContext['wilds'][number],
    distToPlayer: number,
  ): void;
  drawWildOverlay?(
    rc: SceneRenderContext,
    w: SceneRenderContext['wilds'][number],
    distToPlayer: number,
  ): void;
  onFootstep?(rc: SceneRenderContext): void;
  getAmbientMotionCount(): number;
}
