/**
 * Single source of truth for Elf Manor (精灵庄园) actor & HUD layout metrics.
 *
 * Portrait phones (`upright === true`, 780×1688 canvas) keep their original
 * full-height framing and touch geometry untouched. PC / landscape stages
 * (`upright === false`, 1280×720 canvas) scale actors, shadows, hitboxes,
 * speech-bubble anchors, and wooden facility signs down so transitioning from
 * My Home / Overworld into the Manor feels natural rather than zoomed-in.
 */

export interface ManorActorMetrics {
  readonly heroWalkHeight: number;
  readonly heroIdleHeight: number;
  readonly petSize: number;
  readonly headNameOffset: number;
  readonly shadowScale: number;
  readonly followerShadowOffsetX: number;
  readonly companionOffsetX: number;
  readonly companionOffsetY: number;
  readonly arrivalX: number;
  readonly arrivalY: number;
  readonly petHitRx: number;
  readonly petHitOffsetY: number;
  readonly petHitRy: number;
  readonly heartOffsetY: number;
}

const PORTRAIT_MANOR_METRICS: ManorActorMetrics = {
  heroWalkHeight: 256,
  heroIdleHeight: 265,
  petSize: 256,
  headNameOffset: 265,
  shadowScale: 1,
  followerShadowOffsetX: 15,
  companionOffsetX: 218,
  companionOffsetY: 7,
  arrivalX: 365,
  arrivalY: 348,
  petHitRx: 59,
  petHitOffsetY: 84,
  petHitRy: 87,
  heartOffsetY: 160,
};

// On 1280×720 PC/landscape stages, 164–168px sprite boxes yield ~19.8%–21.1%
// visible viewport height (~1.25× My Home's 15%–18%, down from ~33%).
const LANDSCAPE_MANOR_METRICS: ManorActorMetrics = {
  heroWalkHeight: 164,
  heroIdleHeight: 168,
  petSize: 164,
  headNameOffset: 168,
  shadowScale: 0.64,
  followerShadowOffsetX: 10,
  companionOffsetX: 196,
  companionOffsetY: 5,
  arrivalX: 378,
  arrivalY: 348,
  petHitRx: 38,
  petHitOffsetY: 54,
  petHitRy: 56,
  heartOffsetY: 102,
};

export function getManorActorMetrics(upright: boolean): ManorActorMetrics {
  return upright ? PORTRAIT_MANOR_METRICS : LANDSCAPE_MANOR_METRICS;
}

// Measured in the 1280 × 720 stage. The prop and its sign share one native
// button, so pointer, touch and keyboard all have exactly the same destination.
export const MANOR_FACILITIES = [
  { id: 'summon_altar', name: '召唤祭坛', hit: [94, 132, 312, 326], sign: [263, 422, 150, 56] },
  { id: 'manor_games', name: '游艺牌', hit: [919, 117, 252, 156], sign: [1040, 236, 126, 48] },
  { id: 'manor_cook', name: '烹饪锅', hit: [1062, 275, 212, 154], sign: [1152, 396, 128, 49] },
  { id: 'manor_farm', name: '菜园', hit: [949, 431, 293, 155], sign: [1053, 554, 112, 48] },
] as const;

export type ManorFacilityId = typeof MANOR_FACILITIES[number]['id'];
