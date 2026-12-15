import { Container } from 'pixi.js';
import { texture } from './scene.mjs';

// Stand in only for the GPU, ticker and the media downloader. Children
// still belong to a real Pixi stage and are destroyed as in pixiApp.
export let current;
export function resetHost() {
  const callbacks = new Set();
  current = {
    order: [],
    calls: [],
    callbacks,
    requests: [],
    beforeLoad: null,
    disposed: 0,
    stage: new Container(),
  };
  return current;
}
export async function createV2PixiStage(hostEl, options) {
  const data = current;
  data.options = options;
  if (data.unavailable) return { backend: 'canvas_fallback', app: null, destroy() {} };
  const handle = {
    backend: 'memory',
    app: {
      stage: data.stage,
      ticker: {
        add(fn) {
          data.callbacks.add(fn);
        },
        remove(fn) {
          data.callbacks.delete(fn);
        },
      },
      render() {
        data.order.push('render');
        data.firstFrame = data.stage.children[0]?.children[0]?.children[6]?.children.length;
      },
    },
    destroy() {
      data.order.push('destroy');
      data.disposed++;
      data.stage.destroy({ children: true, texture: false });
    },
  };
  data.handle = handle;
  return handle;
}
export async function loadV2Texture(path) {
  current.requests.push(path);
  if (current.beforeLoad) return current.beforeLoad(path);
  return texture(path);
}
