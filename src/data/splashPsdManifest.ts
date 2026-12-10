/**
 * Auto-generated from `shaonian_jinglingwang_6layers.psd` by `scripts/extract-splash-psd.py`.
 * Every layer and interactive widget keeps exact pixel-locked PSD coordinates (1344×756 = 16:9),
 * mapping 1:1 onto the 1280×720 HD game stage with zero aspect distortion.
 */

export interface SplashPsdLayerBox {
  readonly src: string;
  readonly bbox: readonly [number, number, number, number];
  readonly leftPct: number;
  readonly topPct: number;
  readonly widthPct: number;
  readonly heightPct: number;
}

export const SPLASH_PSD_CANVAS = {
  width: 1344,
  height: 756,
} as const;

export const SPLASH_PSD_LAYERS = {
  background: { src: './assets/ui/splash_2013/l1_background.jpg', bbox: [0, 0, 1344, 756], leftPct: 0.0000, topPct: 0.0000, widthPct: 100.0000, heightPct: 100.0000 },
  sideElves: { src: './assets/ui/splash_2013/l2_side_elves.png', bbox: [0, 252, 943, 677], leftPct: 0.0000, topPct: 33.3333, widthPct: 70.1637, heightPct: 56.2169 },
  heroCast: { src: './assets/ui/splash_2013/l3_hero_cast.png', bbox: [684, 0, 1343, 744], leftPct: 50.8929, topPct: 0.0000, widthPct: 49.0327, heightPct: 98.4127 },
  gameLogo: { src: './assets/ui/splash_2013/l4_game_logo.png', bbox: [533, 10, 806, 151], leftPct: 39.6577, topPct: 1.3228, widthPct: 20.3125, heightPct: 18.6508 },
  promoTitle: { src: './assets/ui/splash_2013/l5_promo_title.png', bbox: [31, 130, 580, 357], leftPct: 2.3065, topPct: 17.1958, widthPct: 40.8482, heightPct: 30.0265 },
  dockBase: { src: './assets/ui/splash_2013/l6_dock_base.png', bbox: [0, 420, 1344, 756], leftPct: 0.0000, topPct: 55.5556, widthPct: 100.0000, heightPct: 44.4444 },
} as const satisfies Record<string, SplashPsdLayerBox>;

export type SplashDockWidgetKey = 'fav' | 'desktop' | 'start' | 'register' | 'parents';

export const SPLASH_PSD_WIDGETS: Record<SplashDockWidgetKey, SplashPsdLayerBox> = {
  fav: { src: './assets/ui/splash_2013/l6_btn_fav.png', bbox: [119, 571, 283, 718], leftPct: 8.8542, topPct: 75.5291, widthPct: 12.2024, heightPct: 19.4444 },
  desktop: { src: './assets/ui/splash_2013/l6_btn_desktop.png', bbox: [315, 571, 475, 718], leftPct: 23.4375, topPct: 75.5291, widthPct: 11.9048, heightPct: 19.4444 },
  start: { src: './assets/ui/splash_2013/l6_btn_start.png', bbox: [551, 448, 793, 691], leftPct: 40.9970, topPct: 59.2593, widthPct: 18.0060, heightPct: 32.1429 },
  register: { src: './assets/ui/splash_2013/l6_btn_register.png', bbox: [876, 571, 1042, 718], leftPct: 65.1786, topPct: 75.5291, widthPct: 12.3512, heightPct: 19.4444 },
  parents: { src: './assets/ui/splash_2013/l6_btn_parents.png', bbox: [1073, 571, 1232, 718], leftPct: 79.8363, topPct: 75.5291, widthPct: 11.8304, heightPct: 19.4444 },
};
