/**
 * Auto-generated from `shaonian_jinglingwang_6layers.psd` by `scripts/extract-splash-psd.py`.
 * Every layer and interactive widget keeps exact pixel-locked PSD coordinates (1344×756 = 16:9)
 * with content-hashed filenames so `Cache-Control: immutable` never serves stale bitmaps.
 */

export interface SplashPsdRect {
  readonly bbox: readonly [number, number, number, number];
  readonly leftPct: number;
  readonly topPct: number;
  readonly widthPct: number;
  readonly heightPct: number;
}

export interface SplashPsdLayerBox extends SplashPsdRect {
  readonly src: string;
}

export interface SplashSideWidgetBox extends SplashPsdRect {
  /** Relative `%` rect of floating bubble+icon layer inside this button box */
  readonly bubble: SplashPsdLayerBox;
  /** Relative `%` rect of anchored hexagonal nameplate inside this button box */
  readonly plaque: SplashPsdLayerBox;
}

export const SPLASH_PSD_CANVAS = {
  width: 1344,
  height: 756,
} as const;

export const SPLASH_PSD_LAYERS = {
  background: { src: './assets/ui/splash_2013/l1_background.4a97a264.jpg', bbox: [0, 0, 1344, 756], leftPct: 0.0000, topPct: 0.0000, widthPct: 100.0000, heightPct: 100.0000 },
  sideElves: { src: './assets/ui/splash_2013/l2_side_elves.b63321d1.png', bbox: [0, 252, 943, 677], leftPct: 0.0000, topPct: 33.3333, widthPct: 70.1637, heightPct: 56.2169 },
  heroCast: { src: './assets/ui/splash_2013/l3_hero_cast.1d3fb7ae.png', bbox: [684, 0, 1343, 744], leftPct: 50.8929, topPct: 0.0000, widthPct: 49.0327, heightPct: 98.4127 },
  gameLogo: { src: './assets/ui/splash_2013/l4_game_logo.651b3ea4.png', bbox: [533, 10, 806, 151], leftPct: 39.6577, topPct: 1.3228, widthPct: 20.3125, heightPct: 18.6508 },
  promoTitle: { src: './assets/ui/splash_2013/l5_promo_title.c945de14.png', bbox: [31, 130, 580, 357], leftPct: 2.3065, topPct: 17.1958, widthPct: 40.8482, heightPct: 30.0265 },
  dockBase: { src: './assets/ui/splash_2013/l6_dock_base.9c13e901.png', bbox: [0, 591, 1344, 756], leftPct: 0.0000, topPct: 78.1746, widthPct: 100.0000, heightPct: 21.8254 },
} as const satisfies Record<string, SplashPsdLayerBox>;

export const SPLASH_PSD_NOTICE_SLOT: SplashPsdRect = {
  bbox: [79, 730, 1265, 755], leftPct: 5.8780, topPct: 96.5608, widthPct: 88.2440, heightPct: 3.3069,
};

export const SPLASH_PSD_START_WIDGET: SplashPsdLayerBox = {
  src: './assets/ui/splash_2013/l6_btn_start.8317049a.png',
  bbox: [551, 448, 793, 691], leftPct: 40.9970, topPct: 59.2593, widthPct: 18.0060, heightPct: 32.1429,
};

export type SplashSideWidgetKey = 'fav' | 'desktop' | 'register' | 'parents';

export const SPLASH_PSD_SIDE_WIDGETS: Record<SplashSideWidgetKey, SplashSideWidgetBox> = {
  fav: {
    bbox: [119, 571, 278, 718], leftPct: 8.8542, topPct: 75.5291, widthPct: 11.8304, heightPct: 19.4444,
    bubble: { src: './assets/ui/splash_2013/l6_btn_fav_bubble.aa8de075.png', bbox: [135, 571, 262, 674], leftPct: 10.0629, topPct: 0.0000, widthPct: 79.8742, heightPct: 70.0680 },
    plaque: { src: './assets/ui/splash_2013/l6_btn_fav_plaque.65c07127.png', bbox: [119, 671, 278, 718], leftPct: 0.0000, topPct: 68.0272, widthPct: 100.0000, heightPct: 31.9728 },
  },
  desktop: {
    bbox: [315, 571, 475, 718], leftPct: 23.4375, topPct: 75.5291, widthPct: 11.9048, heightPct: 19.4444,
    bubble: { src: './assets/ui/splash_2013/l6_btn_desktop_bubble.029c7ad8.png', bbox: [332, 571, 459, 674], leftPct: 10.6250, topPct: 0.0000, widthPct: 79.3750, heightPct: 70.0680 },
    plaque: { src: './assets/ui/splash_2013/l6_btn_desktop_plaque.47a17a39.png', bbox: [315, 671, 475, 718], leftPct: 0.0000, topPct: 68.0272, widthPct: 100.0000, heightPct: 31.9728 },
  },
  register: {
    bbox: [876, 571, 1036, 718], leftPct: 65.1786, topPct: 75.5291, widthPct: 11.9048, heightPct: 19.4444,
    bubble: { src: './assets/ui/splash_2013/l6_btn_register_bubble.dfba6cd4.png', bbox: [893, 571, 1020, 674], leftPct: 10.6250, topPct: 0.0000, widthPct: 79.3750, heightPct: 70.0680 },
    plaque: { src: './assets/ui/splash_2013/l6_btn_register_plaque.ef00f880.png', bbox: [876, 671, 1036, 718], leftPct: 0.0000, topPct: 68.0272, widthPct: 100.0000, heightPct: 31.9728 },
  },
  parents: {
    bbox: [1073, 571, 1232, 718], leftPct: 79.8363, topPct: 75.5291, widthPct: 11.8304, heightPct: 19.4444,
    bubble: { src: './assets/ui/splash_2013/l6_btn_parents_bubble.26bc387e.png', bbox: [1089, 571, 1216, 674], leftPct: 10.0629, topPct: 0.0000, widthPct: 79.8742, heightPct: 70.0680 },
    plaque: { src: './assets/ui/splash_2013/l6_btn_parents_plaque.b2aca8a5.png', bbox: [1073, 671, 1232, 718], leftPct: 0.0000, topPct: 68.0272, widthPct: 100.0000, heightPct: 31.9728 },
  },
};
