// Keep the explorable road and the side-on battle arena separate. Both battle
// renderers can be launched with a map image instead of a dedicated backdrop.
export const SHANBEI_SCENE = './assets/maps/map_shanbei.jpg';
export const HARBOR_SCENE = SHANBEI_SCENE;
export const WINDMILL_ARENA = './assets/maps/battle_route11_windmill.75d54a7f.jpg';

export function battleBackdrop(scene: string): string {
  return /(?:^|\/)map_route11(?:_ghibli)?\.jpg$/i.test(scene) ? WINDMILL_ARENA : scene;
}
