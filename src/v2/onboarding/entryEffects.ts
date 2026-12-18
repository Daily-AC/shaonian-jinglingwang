import type { V2RendererBackend } from '../runtime/pixiApp.ts';

interface EntryEffects {
  backend: V2RendererBackend;
  destroy: () => void;
}

// Keep the DOM controls usable while textures arrive and if the WebGL context disappears.
export function attachEntryEffects<T extends EntryEffects>(
  host: HTMLElement,
  pending: Promise<T>,
  assign: (controller: T | null) => void,
  onReady?: (info: { backend: V2RendererBackend }) => void,
) {
  let current: T | undefined;
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    host.removeEventListener('webglcontextlost', fallback, true);
    assign(null);
    current?.destroy();
  };
  const fallback = () => {
    if (closed) return;
    dispose();
    onReady?.({ backend: 'canvas_fallback' });
  };
  host.addEventListener('webglcontextlost', fallback, true);
  void pending.then(controller => {
    if (closed) {
      controller.destroy();
      return;
    }
    current = controller;
    assign(controller);
    onReady?.({ backend: controller.backend });
  }, fallback);
  return dispose;
}
