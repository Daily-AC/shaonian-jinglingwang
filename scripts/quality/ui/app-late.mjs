// Keep the lazy chunk pending until the test completes the simulated download.
import { resources } from './app-boundary.mjs';
const id = new URL(import.meta.url).searchParams.get('component');
if (resources[id]) await resources[id];
export { Festival, HomePhoto } from './app-boundary.mjs';
