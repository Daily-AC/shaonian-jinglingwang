/**
 * Production Client Bootloader.
 *
 * Loads core global stylesheets and mounts `App.tsx`.
 */

import { useEffect } from 'react';
import './styles/tokens.css';
import './styles/ghibli-ui.css';
import './styles/game.css';
import './styles/j92.css';
import './styles/home-slice.css';
import './styles/battle-slice.css';
import './styles/loading-mobile.css';
import './styles/feedback-ux.css';
import App from './App.tsx';

export default function V1BootApp() {
  useEffect(() => {
    window.__SNJLW_BOOT_DONE__?.();
  }, []);
  return <App />;
}
